"use server";
import { requireModuleAction, requirePlatformAction } from "@/lib/auth/module-access"
import { toPhoneSignal } from "@/lib/cadastros/client-identity/phone";
import { clientEditorTags, canReadClientRegister, CLIENT_LOOKUP_SELECT, CLIENT_REGISTER_SELECT } from "@/lib/cadastros/client-privacy";
import { etiquetasComMarcas, lerExtras, type ClienteExtras } from "@/lib/cadastros/client-extras";
import { lerFichaDoCliente, type LeituraFicha } from "@/lib/cadastros/cliente-ficha";
import { leituraEmpresaWhere } from "@/lib/gastos/read-scope";
import { getEnterprisePermissions, getPermissionsFromSession } from "@/lib/auth/enterprise-permissions";


import { Prisma, StatusOrdemServico } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { withPrismaSafe } from "@/lib/prisma";
import {
  createProduct,
  updateProduct,
  PRODUCT_WRITE_AUDIT_SOURCE,
} from "@/lib/cadastros/product-write-service";
import type {
  ProductWriteInput,
  ProductWriteResult,
} from "@/lib/cadastros/product-write-contract";
import { createClient, updateClient } from "@/lib/cadastros/client-write-service";
import {
  clientWriteImportMessage,
  type ClientWriteInput,
  type ClientWriteResult,
} from "@/lib/cadastros/client-write-contract";
import { applyStockMutation } from "@/lib/estoque/stock-ledger-service";
import { assertProductCommercialSaleSupported } from "@/lib/cadastros/product-commercial-contract";
import { productVariantIssue } from "@/lib/vestuario/guard-contract";
import type { ExistingProdutoLite } from "@/lib/produtos/duplicate-product";
import { validarGtin, type GtinFormato } from "@/lib/cadastros/gtin";
import {
  chaveNomeCadastro,
  digitosCadastro,
  encontrarNomeDuplicado,
  nomeCadastroParaGravar,
} from "@/lib/cadastros/nome-cadastro";
import {
  requireCadastrosActionAccess,
  requireCadastrosActionSession,
  requireCadastrosStoreAccess,
} from "@/lib/cadastros/cadastros-action-access";
import { canSeeCadastrosStoreRecord } from "@/lib/cadastros/cadastros-api-access";
import {
  cadastrosAuditActorLabel,
  cadastrosAuditPrincipalFromSession,
} from "@/lib/cadastros/cadastros-audit-principal";
import {
  consultarProdutosSql,
  MENSAGEM_ERRO_FILTROS_PRODUTOS,
  normalizarFiltroImportacao,
  resolverUltimoBatchProdutos,
  type ErroFiltrosProdutos,
  type ProdutosListagemFiltros,
} from "@/lib/cadastros/produtos-listagem-sql";
import {
  consultarClientesSql,
  consultarEtiquetasClientes,
  MENSAGEM_ERRO_LISTA_CLIENTES,
  type ClientesListagemInput,
} from "@/lib/cadastros/clientes-listagem-sql";
import { consultarOrdensPorTecnico, type OrdensDoTecnico } from "@/lib/cadastros/tecnicos-ordens";
import {
  avaliarAptidaoAtivacao,
  estadoConferencia,
  getImportacaoMetadata,
  isSyntheticImportSku,
  marcarLoteRevisado,
  MENSAGEM_PRECO_OBRIGATORIO,
  type EstadoConferencia,
  type ProdutoImportMatch,
} from "@/lib/cadastros/importacao-produtos";
import { pickPrimaryImage } from "@/lib/catalog/produto-media";
import { getProdutoFiscal } from "@/lib/produto-fiscal";
import {
  classificarBarcode,
  fabricaProvedorPadrao,
  lerEnvBarcode,
  memoLookupGlobal,
  resolverCodigoBarrasCore,
  type ProdutoNormalizado,
  type ProvedorId,
  type ResultadoCadeia,
  type TentativaLookup,
} from "@/lib/barcode-lookup";

export type CadastrosKpiIcon =
  | "Users"
  | "Package"
  | "Wrench"
  | "Truck"
  | "HardHat"
  | "Smartphone"
  | "AlertTriangle"
  | "RefreshCw";

export type CadastrosKpi = {
  label: string;
  value: number;
  icon: CadastrosKpiIcon;
};

export type CadastrosSaudeItem = { label: string; value: number };

export type CadastrosProdutoAlerts = {
  estoqueBaixo: number;
  semPreco: number;
  semFornecedor: number;
  margemBaixa: number;
  prontosMarketplace: number;
};

export type CadastrosIaStats = {
  produtosProntosMarketplace: number;
  produtosSemImagem: number;
  anunciosPendentes: number;
  duplicadosEncontrados: number;
  /** Produtos ativos sem NCM (`metadata.fiscal.ncm` ou o legado `metadata.ncm`). */
  produtosSemNcm: number;
};

export type CadastrosDashboardStats = {
  kpis: CadastrosKpi[];
  saude: CadastrosSaudeItem[];
  produtoAlerts: CadastrosProdutoAlerts;
  ia: CadastrosIaStats;
};

/**
 * Fornecedores, técnicos, serviços e modelos: a tela busca na lista já carregada, então
 * ela precisa vir inteira. O teto só protege o servidor (era 500 e escondia cadastros).
 */
const LIMITE_LISTA_CADASTRO = 5000;

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  const v = Math.round((part / total) * 100);
  return Math.max(0, Math.min(100, v));
}

/**
 * Estatísticas do dashboard do Cadastros HUB.
 * Importante: se alguma tabela/model não existir no banco em produção, `withPrismaSafe` retorna 0 sem quebrar UI.
 */
export async function getCadastrosDashboardStats(storeId: string): Promise<CadastrosDashboardStats> {
  await requireModuleAction(storeId, "catalog")

  const { storeId: sid } = await requireCadastrosActionAccess(storeId, "hub");
  storeId = sid;
  const now = new Date();
  const monthStart = startOfMonth(now);

  const [
    totalClientes,
    clientesComTelefone,
    clientesAtualizadosMes,
    totalProdutos,
    produtosAtivos,
    produtosAtualizadosMes,
    produtosSemPreco,
    produtosSemSku,
    produtosSemFornecedor,
    produtosEstoqueBaixo,
    totalServicos,
    servicosAtualizadosMes,
    servicosComGarantia,
    fornecedoresAtivos,
    categoriasAtivas,
    marcasAtivas,
    tecnicosAtivos,
    equipamentosModelosAtivos,
  ] = await Promise.all([
    withPrismaSafe((db) => db.cliente.count({ where: { storeId } }), 0),
    withPrismaSafe((db) => db.cliente.count({ where: { storeId, phone: { not: null } } }), 0),
    withPrismaSafe((db) => db.cliente.count({ where: { storeId, updatedAt: { gte: monthStart } } }), 0),

    withPrismaSafe((db) => db.produto.count({ where: { storeId } }), 0),
    withPrismaSafe((db) => db.produto.count({ where: { storeId, active: true } }), 0),
    withPrismaSafe((db) => db.produto.count({ where: { storeId, updatedAt: { gte: monthStart } } }), 0),
    withPrismaSafe((db) => db.produto.count({ where: { storeId, price: { lte: 0 } } }), 0),
    withPrismaSafe((db) => db.produto.count({ where: { storeId, OR: [{ sku: null }, { sku: "" }] } }), 0),
    withPrismaSafe((db) => db.produto.count({ where: { storeId, supplierName: "" } }), 0),
    withPrismaSafe((db) => db.produto.count({ where: { storeId, stock: { gt: 0, lt: 6 } } }), 0),

    withPrismaSafe((db) => db.servico.count({ where: { storeId } }), 0),
    withPrismaSafe((db) => db.servico.count({ where: { storeId, updatedAt: { gte: monthStart } } }), 0),
    withPrismaSafe((db) => db.servico.count({ where: { storeId, warrantyDays: { gt: 0 } } }), 0),

    withPrismaSafe((db) => db.fornecedor.count({ where: { storeId, active: true } }), 0),
    withPrismaSafe((db) => db.categoriaCadastro.count({ where: { storeId, active: true } }), 0),
    withPrismaSafe((db) => db.marcaCadastro.count({ where: { storeId, active: true } }), 0),
    withPrismaSafe((db) => db.tecnico.count({ where: { storeId, active: true } }), 0),
    withPrismaSafe((db) => db.equipamentoModelo.count({ where: { storeId, active: true } }), 0),
  ]);

  // Mesma conta do filtro `margem: "baixa"` (produtos-listagem-sql), na loja inteira.
  const margemBaixa = await withPrismaSafe(async (db) => {
    const rows = await db.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(*)::int AS "n" FROM "estoque_produtos" p
      WHERE p."storeId" = ${storeId} AND p."price" > 0
        AND p."price" - COALESCE(p."price_cost", 0) > 0
        AND p."price" - COALESCE(p."price_cost", 0) < p."price" * 0.2
    `;
    return Number(rows[0]?.n ?? 0);
  }, 0);

  // "Prontos p/ Marketplace": heurística mínima (sem inventar features).
  const prontosMarketplace = await withPrismaSafe(
    (db) =>
      db.produto.count({
        where: {
          storeId,
          active: true,
          price: { gt: 0 },
          stock: { gt: 0 },
          category: { not: null },
        },
      }),
    0
  );

  const produtosSemImagem = await withPrismaSafe(
    async (db) => {
      const total = await db.produto.count({ where: { storeId } });
      if (total <= 0) return 0;
      const withAnyMedia = await db.productMedia.count({
        where: { storeId },
      });
      // count de mídia não é count de produtos; calculo correto via distinct productId.
      const distinct = await db.productMedia.findMany({
        where: { storeId },
        select: { productId: true },
        distinct: ["productId"],
      });
      const productsWithMedia = distinct.length;
      return Math.max(0, total - productsWithMedia);
    },
    0
  );

  const anunciosPendentes = await withPrismaSafe(
    (db) =>
      db.marketplaceListing.count({
        where: {
          storeId,
          status: { in: ["draft", "pending", "error"] },
        },
      }),
    0
  );

  const duplicadosEncontrados = await withPrismaSafe(
    async (db) => {
      // Heurística mínima: documentos de cliente duplicados (não vazio) + SKU duplicado (não vazio)
      const [dupDocs, dupSkus] = await Promise.all([
        db.cliente.groupBy({
          by: ["document"],
          where: { storeId, document: { not: "" } },
          _count: { _all: true },
          having: { document: { _count: { gt: 1 } } },
        }),
        db.produto.groupBy({
          by: ["sku"],
          where: { storeId, sku: { not: null } },
          _count: { _all: true },
          having: { sku: { _count: { gt: 1 } } },
        }),
      ]);
      const docsExtra = dupDocs.reduce((acc, g) => acc + Math.max(0, (g._count?._all ?? 0) - 1), 0);
      const skusExtra = dupSkus.reduce((acc, g) => acc + Math.max(0, (g._count?._all ?? 0) - 1), 0);
      return docsExtra + skusExtra;
    },
    0
  );

  const produtosSemNcm = await withPrismaSafe(async (db) => {
    const rows = await db.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(*)::int AS "n" FROM "estoque_produtos" p
      WHERE p."storeId" = ${storeId} AND p."active" = true
        AND COALESCE(NULLIF(p."metadata" #>> '{fiscal,ncm}', ''), NULLIF(p."metadata" #>> '{ncm}', '')) IS NULL
    `;
    return Number(rows[0]?.n ?? 0);
  }, 0);

  const equipamentosComPecasCompativeisPct = await withPrismaSafe(
    async (db) => {
      const total = await db.equipamentoModelo.count({ where: { storeId } });
      if (total <= 0) return 0;
      // JsonB: `count` com not null pode conflitar com tipos; faz via findMany + filtro.
      const rows = await db.equipamentoModelo.findMany({
        where: { storeId },
        select: { compatibleParts: true },
        take: 5000,
      });
      const withParts = rows.filter((r) => Array.isArray(r.compatibleParts) && r.compatibleParts.length > 0).length;
      return pct(withParts, total);
    },
    0
  );

  // incompletos: produtos com preço<=0 ou sem categoria/sku + serviços sem categoria ou preço<=0 + clientes sem telefone
  const cadastrosIncompletos = produtosSemPreco + produtosSemSku + produtosSemFornecedor;

  const atualizadosEsteMes = clientesAtualizadosMes + produtosAtualizadosMes + servicosAtualizadosMes;

  const kpis: CadastrosKpi[] = [
    { label: "Clientes cadastrados", value: totalClientes, icon: "Users" },
    { label: "Produtos ativos", value: produtosAtivos, icon: "Package" },
    { label: "Serviços cadastrados", value: totalServicos, icon: "Wrench" },
    { label: "Fornecedores ativos", value: fornecedoresAtivos, icon: "Truck" },
    { label: "Técnicos cadastrados", value: tecnicosAtivos, icon: "HardHat" },
    { label: "Equipamentos / modelos", value: equipamentosModelosAtivos, icon: "Smartphone" },
    { label: "Cadastros incompletos", value: cadastrosIncompletos, icon: "AlertTriangle" },
    { label: "Atualizados este mês", value: atualizadosEsteMes, icon: "RefreshCw" },
  ];

  const saude: CadastrosSaudeItem[] = [
    { label: "Clientes com telefone", value: pct(clientesComTelefone, totalClientes) },
    { label: "Produtos com SKU", value: pct(totalProdutos - produtosSemSku, totalProdutos) },
    { label: "Produtos com preço", value: pct(totalProdutos - produtosSemPreco, totalProdutos) },
    { label: "Serviços com garantia", value: pct(servicosComGarantia, totalServicos) },
    // Fornecedor com CNPJ (model existe, mas “document” é livre; usamos document != "")
    {
      label: "Fornecedores com CNPJ",
      value: await withPrismaSafe(
        async (db) => {
          const total = await db.fornecedor.count({ where: { storeId } });
          const withDoc = await db.fornecedor.count({ where: { storeId, document: { not: "" } } });
          return pct(withDoc, total);
        },
        0
      ),
    },
    { label: "Equipamentos com peças compatíveis", value: equipamentosComPecasCompativeisPct },
  ];

  const produtoAlerts: CadastrosProdutoAlerts = {
    estoqueBaixo: produtosEstoqueBaixo,
    semPreco: produtosSemPreco,
    semFornecedor: produtosSemFornecedor,
    margemBaixa,
    prontosMarketplace,
  };

  const ia: CadastrosIaStats = {
    produtosProntosMarketplace: prontosMarketplace,
    produtosSemImagem,
    anunciosPendentes,
    duplicadosEncontrados,
    produtosSemNcm,
  };

  return { kpis, saude, produtoAlerts, ia };
}

export type FornecedorDTO = {
  id: string;
  nome: string;
  razaoSocial: string;
  cnpj: string;
  contato: string;
  whatsapp: string;
  email: string;
  endereco: string;
  produtos: string;
  prazo: string;
  pagamento: string;
  observacoes: string;
  /** Última alteração do CADASTRO (dd/mm/aaaa) — não existe registro de compra por fornecedor. */
  alteradoEm: string;
  status: "Ativo" | "Inativo";
};

export async function listFornecedores(storeId: string): Promise<FornecedorDTO[]> {
  await requireModuleAction(storeId, "catalog")

  const { storeId: sid } = await requireCadastrosActionAccess(storeId, "hub");
  const rows = await prisma.fornecedor.findMany({
    where: { storeId: sid },
    orderBy: { updatedAt: "desc" },
    take: LIMITE_LISTA_CADASTRO,
  });
  return rows.map((f) => ({
    id: f.id,
    nome: f.name,
    razaoSocial: f.legalName,
    cnpj: f.document || "—",
    contato: f.contactName || "—",
    whatsapp: f.whatsapp || "—",
    email: f.email || "—",
    endereco: f.address || "",
    produtos: f.productsProvided || "",
    prazo: f.avgLeadTime || "—",
    pagamento: f.paymentTerms || "—",
    observacoes: f.notes ?? "",
    alteradoEm: fmtDataBR(f.updatedAt),
    status: f.active ? "Ativo" : "Inativo",
  }));
}

export async function upsertFornecedor(
  storeId: string,
  input: {
    id?: string;
    nome: string;
    razaoSocial?: string;
    cnpj?: string;
    contato?: string;
    whatsapp?: string;
    email?: string;
    endereco?: string;
    produtos?: string;
    prazo?: string;
    pagamento?: string;
    observacoes?: string;
    active?: boolean;
  }
): Promise<{ id: string }> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const atual = input.id
    ? await prisma.fornecedor.findFirst({
        where: { id: input.id, storeId },
        select: { id: true, name: true, legalName: true, contactName: true, document: true },
      })
    : null;
  if (input.id && !atual) throw new Error("Fornecedor não encontrado");

  // Nome fantasia/razão social preservam a grafia (siglas como LTDA/ME); contato é pessoa.
  const nome = nomeCadastroParaGravar(input.nome, "preservar", atual?.name);
  if (!nome) throw new Error("Nome obrigatório");

  const common = {
    name: nome,
    legalName: nomeCadastroParaGravar(input.razaoSocial, "preservar", atual?.legalName),
    contactName: nomeCadastroParaGravar(input.contato, "pessoa", atual?.contactName),
    document: (input.cnpj ?? "").trim(),
    phone: "", // UI atual não tem campo telefone separado do whatsapp; manter vazio por enquanto
    whatsapp: (input.whatsapp ?? "").trim(),
    email: (input.email ?? "").trim(),
    address: (input.endereco ?? "").trim(),
    productsProvided: (input.produtos ?? "").trim(),
    avgLeadTime: (input.prazo ?? "").trim(),
    paymentTerms: (input.pagamento ?? "").trim(),
    notes: (input.observacoes ?? "").trim() || null,
    active: input.active ?? true,
  } as const;

  // Duplicidade por loja: mesmo documento, ou mesmo nome quando os documentos não divergem.
  // Só é checada quando nome/documento mudam — registros legados duplicados seguem editáveis.
  const doc = digitosCadastro(common.document);
  const mudouIdentidade =
    !atual || chaveNomeCadastro(atual.name) !== chaveNomeCadastro(nome) || digitosCadastro(atual.document) !== doc;
  if (mudouIdentidade) {
    const outros = await prisma.fornecedor.findMany({ where: { storeId }, select: { id: true, name: true, document: true } });
    const conflito = outros.find((f) => {
      if (f.id === input.id) return false;
      const docOutro = digitosCadastro(f.document);
      if (doc.length >= 11 && docOutro === doc) return true;
      const docsDivergem = doc.length >= 11 && docOutro.length >= 11 && docOutro !== doc;
      return !docsDivergem && chaveNomeCadastro(f.name) === chaveNomeCadastro(nome);
    });
    if (conflito) throw new Error(`Já existe o fornecedor “${conflito.name}” nesta loja.`);
  }

  if (input.id) {
    const updated = await prisma.fornecedor.update({ where: { id: input.id }, data: common, select: { id: true } });
    revalidatePath("/dashboard/cadastros-v2");
    return updated;
  }

  const created = await prisma.fornecedor.create({ data: { ...common, storeId }, select: { id: true } });
  revalidatePath("/dashboard/cadastros-v2");
  return created;
}

export type CategoriaCadastroType = "produto" | "servico" | "equipamento" | "geral";

export type CategoriaCadastroDTO = {
  id: string;
  name: string;
  type: CategoriaCadastroType;
  active: boolean;
};

export async function listCategorias(storeId: string): Promise<CategoriaCadastroDTO[]> {
  await requireModuleAction(storeId, "catalog")

  const sid = await requireCadastrosStoreAccess(storeId);
  const rows = await prisma.categoriaCadastro.findMany({
    where: { storeId: sid },
    orderBy: [{ type: "asc" }, { name: "asc" }],
    take: 1000,
  });
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    type: (c.type as CategoriaCadastroType) || "geral",
    active: c.active,
  }));
}

export async function upsertCategoria(
  storeId: string,
  input: { id?: string; name: string; type: CategoriaCadastroType; active?: boolean }
): Promise<{ id: string; name: string }> {
  await requireModuleAction(storeId, "catalog")

  const sid = await requireCadastrosStoreAccess(storeId);
  const type = input.type || "geral";
  const existing = input.id
    ? await prisma.categoriaCadastro.findFirst({ where: { id: input.id, storeId: sid }, select: { id: true, name: true, type: true } })
    : null;
  if (input.id && !existing) throw new Error("Categoria não encontrada");
  const name = nomeCadastroParaGravar(input.name, "rotulo", existing?.name);
  if (!name) throw new Error("Nome obrigatório");

  const common = {
    name,
    type,
    active: input.active ?? true,
  } as const;

  // Mesmo tipo + mesma chave (sem caixa/acento/espaço) = mesma categoria.
  const mesmoTipo = await prisma.categoriaCadastro.findMany({
    where: { storeId: sid, type },
    select: { id: true, name: true, active: true },
  });

  if (input.id && existing) {
    if (chaveNomeCadastro(existing.name) !== chaveNomeCadastro(name) || existing.type !== type) {
      const conflito = encontrarNomeDuplicado(name, mesmoTipo, (c) => c.name, existing.id);
      if (conflito) throw new Error(`Já existe a categoria “${conflito.name}” neste tipo.`);
    }
    const updated = await prisma.categoriaCadastro.update({ where: { id: input.id }, data: common, select: { id: true, name: true } });
    revalidatePath("/dashboard/cadastros-v2");
    return updated;
  }

  // Dedup antes de criar: "Películas", "peliculas" e "PELÍCULAS " são a mesma categoria.
  const dup = encontrarNomeDuplicado(name, mesmoTipo, (c) => c.name);
  if (dup) {
    if (!dup.active) {
      await prisma.categoriaCadastro.update({ where: { id: dup.id }, data: { active: true } });
    }
    revalidatePath("/dashboard/cadastros-v2");
    return { id: dup.id, name: dup.name };
  }

  const created = await prisma.categoriaCadastro.create({ data: { ...common, storeId: sid }, select: { id: true, name: true } });
  revalidatePath("/dashboard/cadastros-v2");
  return created;
}

export type MarcaCadastroDTO = {
  id: string;
  name: string;
  type: string;
  active: boolean;
};

export async function listMarcas(storeId: string): Promise<MarcaCadastroDTO[]> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const rows = await prisma.marcaCadastro.findMany({
    where: { storeId },
    orderBy: [{ type: "asc" }, { name: "asc" }],
    take: 2000,
  });
  return rows.map((m) => ({
    id: m.id,
    name: m.name,
    type: m.type,
    active: m.active,
  }));
}

export async function upsertMarca(
  storeId: string,
  input: { id?: string; name: string; type?: string; active?: boolean }
): Promise<{ id: string; name: string }> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  // Marca é nome próprio de fabricante: grafia preservada ("LG", "iPhone", "Xiaomi").
  const existing = input.id
    ? await prisma.marcaCadastro.findFirst({ where: { id: input.id, storeId }, select: { id: true, name: true } })
    : null;
  if (input.id && !existing) throw new Error("Marca não encontrada");
  const name = nomeCadastroParaGravar(input.name, "preservar", existing?.name);
  if (!name) throw new Error("Nome obrigatório");
  const type = (input.type ?? "").trim();

  const common = {
    name,
    type,
    active: input.active ?? true,
  } as const;

  const mesmoTipo = await prisma.marcaCadastro.findMany({
    where: { storeId, type },
    select: { id: true, name: true, active: true },
  });

  if (input.id && existing) {
    if (chaveNomeCadastro(existing.name) !== chaveNomeCadastro(name)) {
      const conflito = encontrarNomeDuplicado(name, mesmoTipo, (m) => m.name, existing.id);
      if (conflito) throw new Error(`Já existe a marca “${conflito.name}”.`);
    }
    const updated = await prisma.marcaCadastro.update({ where: { id: input.id }, data: common, select: { id: true, name: true } });
    revalidatePath("/dashboard/cadastros-v2");
    return updated;
  }

  // Dedup sem caixa/acento/espaço: reativa marca inativa de mesmo nome em vez de criar duplicata.
  const dup = encontrarNomeDuplicado(name, mesmoTipo, (m) => m.name);
  if (dup) {
    if (!dup.active) {
      await prisma.marcaCadastro.update({ where: { id: dup.id }, data: { active: true } });
    }
    revalidatePath("/dashboard/cadastros-v2");
    return { id: dup.id, name: dup.name };
  }

  const created = await prisma.marcaCadastro.create({ data: { ...common, storeId }, select: { id: true, name: true } });
  revalidatePath("/dashboard/cadastros-v2");
  return created;
}

/**
 * Lista valores distintos de categoria/marca **já gravados em produtos** da loja.
 * Usado para o autocomplete do modal de produto cobrir também strings legadas
 * (importadores, planilhas) que ainda não estão no dicionário CategoriaCadastro/MarcaCadastro.
 */
export async function listCategoriasMarcasUsadasEmProduto(
  storeId: string
): Promise<{ categorias: string[]; marcas: string[] }> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  try {
    const [cats, brs] = await Promise.all([
      prisma.produto.findMany({
        where: { storeId, category: { not: null } },
        select: { category: true },
        distinct: ["category"],
        take: 2000,
      }),
      prisma.produto.findMany({
        where: { storeId, brand: { not: "" } },
        select: { brand: true },
        distinct: ["brand"],
        take: 2000,
      }),
    ]);
    const categorias = cats
      .map((c) => (c.category ?? "").trim())
      .filter((s) => s.length > 0);
    const marcas = brs
      .map((b) => (b.brand ?? "").trim())
      .filter((s) => s.length > 0);
    return { categorias, marcas };
  } catch {
    return { categorias: [], marcas: [] };
  }
}

export type TecnicoDTO = {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  specialty: string;
  commissionPercent: number;
  active: boolean;
};

export async function listTecnicos(storeId: string): Promise<TecnicoDTO[]> {
  await requireModuleAction(storeId, "service")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const rows = await prisma.tecnico.findMany({
    where: { storeId },
    orderBy: { updatedAt: "desc" },
    take: LIMITE_LISTA_CADASTRO,
  });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    email: t.email,
    phone: t.phone,
    role: t.role,
    specialty: t.specialty,
    commissionPercent: Number(t.commissionPercent ?? 0),
    active: t.active,
  }));
}

/** Ordens abertas e entregues de cada técnico cadastrado (canceladas não contam). */
export async function contarOrdensPorTecnico(storeId: string): Promise<Record<string, OrdensDoTecnico>> {
  await requireModuleAction(storeId, "service")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  return consultarOrdensPorTecnico(storeId);
}

export async function upsertTecnico(
  storeId: string,
  input: {
    id?: string;
    name: string;
    email?: string;
    phone?: string;
    role?: string;
    specialty?: string;
    commissionPercent?: number;
    active?: boolean;
  }
): Promise<{ id: string }> {
  await requireModuleAction(storeId, "service")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const atual = input.id
    ? await prisma.tecnico.findFirst({ where: { id: input.id, storeId }, select: { id: true, name: true } })
    : null;
  const name = nomeCadastroParaGravar(input.name, "pessoa", atual?.name);
  if (!name) throw new Error("Nome obrigatório");

  const common = {
    name,
    email: (input.email ?? "").trim(),
    phone: (input.phone ?? "").trim(),
    role: (input.role ?? "").trim(),
    specialty: (input.specialty ?? "").trim(),
    commissionPercent: Number(input.commissionPercent ?? 0),
    active: input.active ?? true,
  } as const;

  if (!atual || chaveNomeCadastro(atual.name) !== chaveNomeCadastro(name)) {
    const outros = await prisma.tecnico.findMany({ where: { storeId }, select: { id: true, name: true } });
    const conflito = encontrarNomeDuplicado(name, outros, (t) => t.name, input.id);
    if (conflito) throw new Error(`Já existe o técnico “${conflito.name}” nesta loja.`);
  }

  if (input.id) {
    const existing = atual;
    if (!existing) throw new Error("Técnico não encontrado");
    const updated = await prisma.tecnico.update({ where: { id: input.id }, data: common, select: { id: true } });
    revalidatePath("/dashboard/cadastros-v2");
    return updated;
  }

  const created = await prisma.tecnico.create({ data: { ...common, storeId }, select: { id: true } });
  revalidatePath("/dashboard/cadastros-v2");
  return created;
}

export type EquipamentoModeloDTO = {
  id: string;
  name: string;
  brand: string;
  type: string;
  year: number;
  averageRepairTime: string;
  active: boolean;
  compatibleParts: string[];
  commonDefects: string[];
  recommendedChecklist: string[];
};

function jsonStringArray(v: unknown): string[] {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
  return [];
}

export async function listEquipamentosModelos(storeId: string): Promise<EquipamentoModeloDTO[]> {
  await requireModuleAction(storeId, "deviceCatalog")

  storeId = (await requireCadastrosActionAccess(storeId, "shared")).storeId;
  const rows = await prisma.equipamentoModelo.findMany({
    where: { storeId },
    orderBy: { updatedAt: "desc" },
    take: LIMITE_LISTA_CADASTRO,
  });
  return rows.map((e) => ({
    id: e.id,
    name: e.name,
    brand: e.brand,
    type: e.type,
    year: e.year,
    averageRepairTime: e.averageRepairTime,
    active: e.active,
    compatibleParts: jsonStringArray(e.compatibleParts),
    commonDefects: jsonStringArray(e.commonDefects),
    recommendedChecklist: jsonStringArray(e.recommendedChecklist),
  }));
}

export async function upsertEquipamentoModelo(
  storeId: string,
  input: {
    id?: string;
    name: string;
    brand?: string;
    type?: string;
    year?: number;
    compatibleParts?: string[];
    commonDefects?: string[];
    recommendedChecklist?: string[];
    averageRepairTime?: string;
    active?: boolean;
  }
): Promise<{ id: string }> {
  await requireModuleAction(storeId, "deviceCatalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  // Modelo e marca são grafias de fabricante ("iPhone 11", "Galaxy A15"): só limpeza de espaços.
  const atual = input.id
    ? await prisma.equipamentoModelo.findFirst({ where: { id: input.id, storeId }, select: { id: true, name: true, brand: true, type: true } })
    : null;
  const name = nomeCadastroParaGravar(input.name, "preservar", atual?.name);
  if (!name) throw new Error("Nome obrigatório");
  const brand = nomeCadastroParaGravar(input.brand, "preservar", atual?.brand);

  // Duplicidade: mesma marca + mesmo modelo na loja. Só checa quando marca/modelo mudam.
  const chaveModelo = (m: { name: string; brand: string }) => `${chaveNomeCadastro(m.brand)}|${chaveNomeCadastro(m.name)}`;
  if (!atual || chaveModelo(atual) !== chaveModelo({ name, brand })) {
    const outros = await prisma.equipamentoModelo.findMany({ where: { storeId }, select: { id: true, name: true, brand: true } });
    const conflito = outros.find((o) => o.id !== input.id && chaveModelo(o) === chaveModelo({ name, brand }));
    if (conflito) throw new Error(`Já existe o modelo “${[conflito.brand, conflito.name].filter(Boolean).join(" ")}” nesta loja.`);
  }

  const common = {
    name,
    brand,
    type: nomeCadastroParaGravar(input.type, "rotulo", atual?.type),
    year: Math.max(0, Math.trunc(input.year ?? 0)),
    compatibleParts: input.compatibleParts ?? undefined,
    commonDefects: input.commonDefects ?? undefined,
    recommendedChecklist: input.recommendedChecklist ?? undefined,
    averageRepairTime: (input.averageRepairTime ?? "").trim(),
    active: input.active ?? true,
  } as const;

  if (input.id) {
    const existing = atual;
    if (!existing) throw new Error("Modelo não encontrado");
    const updated = await prisma.equipamentoModelo.update({ where: { id: input.id }, data: common, select: { id: true } });
    revalidatePath("/dashboard/cadastros-v2");
    return updated;
  }

  const created = await prisma.equipamentoModelo.create({ data: { ...common, storeId }, select: { id: true } });
  revalidatePath("/dashboard/cadastros-v2");
  return created;
}

export async function countProdutoImagens(storeId: string): Promise<{ total: number; distinctProducts: number }> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const total = await withPrismaSafe((db) => db.productMedia.count({ where: { storeId } }), 0);
  const distinctProducts = await withPrismaSafe(
    async (db) => {
      const distinct = await db.productMedia.findMany({
        where: { storeId },
        select: { productId: true },
        distinct: ["productId"],
      });
      return distinct.length;
    },
    0
  );
  return { total, distinctProducts };
}

export async function countMarketplaceListings(storeId: string): Promise<{ total: number; pending: number }> {
  await requireModuleAction(storeId, "marketplace")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const total = await withPrismaSafe((db) => db.marketplaceListing.count({ where: { storeId } }), 0);
  const pending = await withPrismaSafe(
    (db) => db.marketplaceListing.count({ where: { storeId, status: { in: ["draft", "pending", "error"] } } }),
    0
  );
  return { total, pending };
}

export type ClienteKind = "PF" | "PJ";

export type ClienteDTO = {
  id: string;
  nome: string;
  tipo: ClienteKind;
  telefone: string;
  email: string;
  documento: string;
  cidade: string;
  uf: string;
  endereco: string;
  /** Endereço em partes, para a ficha. `endereco` continua sendo a linha pronta. */
  enderecoPartes?: { rua: string; numero: string; bairro: string; cep: string };
  observacoes: string;
  totalGasto: number;
  ultimaCompra: string;
  tags: string[];
  /**
   * `Cliente.tags` cru (JSONB). Pode ser array (modelo legado) ou objeto
   * estruturado (importador GestaoClick / form `/dashboard/clientes`).
   * Exposto para que o modal de edição preserve campos não exibidos
   * (rg, financial, etc.) no round-trip salvar.
   */
  tagsRaw: Record<string, unknown> | string[] | null;
  status: "Ativo" | "Inativo";
};

export type ProdutoDTO = {
  id: string;
  /** Capa do produto. Ausente quando a tela não pediu; `null` quando não há foto. */
  foto?: string | null;
  nome: string;
  sku: string;
  barras: string;
  categoria: string;
  marca: string;
  fornecedor: string;
  estoque: number;
  custo: number;
  preco: number;
  margem: number;
  garantia: number;
  status: "Ativo" | "Inativo" | "Incompleto";
  /** JSON extensível (IA / integrações) — Fase 1 só persiste, sem motor IA. */
  metadata?: Record<string, unknown> | null;
  /**
   * Resumo da proveniência da importação (`metadata.importacao.ultimoLote`).
   * Alimenta o destaque discreto e os badges da listagem. `null` para produto
   * que nunca veio de planilha.
   */
  importacao?: {
    batchId: string;
    acao: "criado" | "atualizado";
    statusRevisao: "pendente" | "revisado";
    matchPor: ProdutoImportMatch | null;
    fornecedor: string;
    importadoEm: string;
  } | null;
  /** `true` quando o SKU gravado ainda é resíduo de importador (linha-N / IMP-*). */
  skuSintetico?: boolean;
};

/** Extrai o resumo de proveniência exibido na listagem. */
function resumoImportacaoProduto(metadata: unknown): ProdutoDTO["importacao"] {
  const imp = getImportacaoMetadata({ metadata });
  if (!imp) return null;
  const l = imp.ultimoLote;
  return {
    batchId: l.batchId,
    acao: l.acao,
    statusRevisao: l.statusRevisao,
    matchPor: l.matchPor,
    fornecedor: l.fornecedor?.nome ?? "",
    importadoEm: l.importadoEm,
  };
}

export type ServicoDTO = {
  id: string;
  nome: string;
  categoria: string;
  tempo: string;
  custo: number;
  preco: number;
  margem: number;
  garantia: number;
  termo: string;
  active: boolean;
  status: "Ativo" | "Inativo" | "Incompleto";
};

function safeStringArray(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((x) => String(x)).filter(Boolean);
  return [];
}

/**
 * Extrai os "labels" (tags visíveis) tanto do modelo legado (`tags` é array)
 * quanto do estruturado (`tags.labels` é array dentro de objeto).
 */
function extractClienteLabels(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((x) => String(x)).filter(Boolean);
  if (typeof value === "object") {
    const labels = (value as Record<string, unknown>).labels;
    if (Array.isArray(labels)) return labels.map((x) => String(x)).filter(Boolean);
  }
  return [];
}

/**
 * Endereço para exibir/editar. Cobre os dois schemas em uso:
 * - importador GestaoClick: `tags.logradouro` + `tags.numero`
 * - form `/dashboard/clientes`: `tags.address.street` + `tags.address.number`
 */
function partesEnderecoCliente(value: unknown): { rua: string; numero: string; bairro: string; cep: string } {
  const obj = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const address =
    obj.address && typeof obj.address === "object" && !Array.isArray(obj.address)
      ? (obj.address as Record<string, unknown>)
      : null;
  const ler = (novo: string, legado: string) => String(address?.[novo] ?? obj[legado] ?? "").trim();
  const numero = ler("number", "numero");
  const rua = ler("street", "logradouro");
  // A ficha antiga gravava "Rua X, 45" na rua e deixava o número: sem isto ele sairia em dobro.
  const repetido = numero !== "" && rua.endsWith(`, ${numero}`);
  return { rua: repetido ? rua.slice(0, -numero.length - 2) : rua, numero, bairro: ler("neighborhood", "bairro"), cep: ler("cep", "cep") };
}

function extractClienteEndereco(value: unknown): string {
  const { rua, numero } = partesEnderecoCliente(value);
  if (!rua) return "";
  return numero ? `${rua}, ${numero}` : rua;
}

function extractClienteUf(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const obj = value as Record<string, unknown>;
  const address =
    obj.address && typeof obj.address === "object" && !Array.isArray(obj.address)
      ? (obj.address as Record<string, unknown>)
      : null;
  return String(address?.state ?? obj.uf ?? "").trim();
}

function extractClienteObservacoes(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const obj = value as Record<string, unknown>;
  const operational =
    obj.operational && typeof obj.operational === "object" && !Array.isArray(obj.operational)
      ? (obj.operational as Record<string, unknown>)
      : null;
  return String(operational?.notes ?? obj.observacoes ?? "").trim();
}

function fmtDateISO(d: Date | null | undefined): string {
  if (!d) return "—";
  // yyyy-mm-dd para UI mock
  return d.toISOString().slice(0, 10);
}

/** dd/mm/aaaa no fuso da loja. */
function fmtDataBR(d: Date | null | undefined): string {
  return d ? d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—";
}

/** Linha do banco → cadastro completo da tela (só para quem lê o registro inteiro). */
function clienteRegistroDTO(
  c: {
    id: string;
    name: string;
    kind: string;
    phone: string | null;
    email: string | null;
    document: string | null;
    city: string | null;
    tags: unknown;
    active: boolean;
  },
  totalGasto: number,
  ultimaCompra: string,
): ClienteDTO {
  return {
    id: c.id,
    nome: c.name,
    tipo: c.kind === "PJ" ? "PJ" : "PF",
    telefone: c.phone ?? "—",
    email: c.email ?? "",
    documento: c.document || "—",
    cidade: c.city || "—",
    uf: extractClienteUf(c.tags),
    endereco: extractClienteEndereco(c.tags),
    enderecoPartes: partesEnderecoCliente(c.tags),
    observacoes: extractClienteObservacoes(c.tags),
    totalGasto,
    ultimaCompra,
    tags: extractClienteLabels(c.tags),
    tagsRaw: clientEditorTags(c.tags),
    status: c.active ? "Ativo" : "Inativo",
  };
}

/** Só identificação e contato: é o que um perfil sem leitura do cadastro pode receber. */
function clienteConsultaDTO(c: {
  id: string;
  name: string;
  kind: string;
  phone: string | null;
  document: string | null;
  active: boolean;
}): ClienteDTO {
  return { id: c.id, nome: c.name, tipo: c.kind === "PJ" ? "PJ" : "PF", telefone: c.phone ?? "", email: "", documento: c.document ?? "", cidade: "", uf: "", endereco: "", observacoes: "", totalGasto: 0, ultimaCompra: "", tags: [], tagsRaw: null, status: c.active ? "Ativo" : "Inativo" };
}

export type ListagemClientesResultado = {
  clientes: ClienteDTO[];
  /** Total da loja inteira para a busca e os filtros pedidos. */
  total: number;
  /** Etiquetas em uso na loja, para o filtro. */
  etiquetas: string[];
  /** Preenchido quando a consulta falhou: a tela mostra o erro, nunca "nenhum cliente". */
  erro?: string;
};

/**
 * Clientes da tela de Cadastros: busca, filtros, ordem e páginas resolvidos no banco,
 * sobre a loja inteira. `listClientes` continua igual para Operações, vendas e agente.
 */
export async function listClientesPaginado(
  storeId: string,
  opts?: Pick<ClientesListagemInput, "q" | "page" | "pageSize" | "filters" | "orderBy">,
): Promise<ListagemClientesResultado> {
  await requireModuleAction(storeId, "sharedCatalog")

  const gate = await requireCadastrosActionAccess(storeId, "shared");
  storeId = gate.storeId;
  if (!canReadClientRegister(gate.session, storeId)) {
    const r = await consultarClientesSql({ storeId, q: opts?.q, page: 1, pageSize: 50, somenteConsulta: true });
    if (!r.ok) return { clientes: [], total: 0, etiquetas: [], erro: MENSAGEM_ERRO_LISTA_CLIENTES };
    return { clientes: r.rows.map(clienteConsultaDTO), total: r.rows.length, etiquetas: [] };
  }
  const [r, etiquetas] = await Promise.all([
    consultarClientesSql({
      storeId,
      q: opts?.q,
      page: opts?.page,
      pageSize: opts?.pageSize,
      filters: opts?.filters,
      orderBy: opts?.orderBy,
    }),
    consultarEtiquetasClientes(storeId),
  ]);
  if (!r.ok) return { clientes: [], total: 0, etiquetas, erro: MENSAGEM_ERRO_LISTA_CLIENTES };
  return {
    clientes: r.rows.map((c) => clienteRegistroDTO(c, c.totalGasto, fmtDataBR(c.ultimaCompra))),
    total: r.total,
    etiquetas,
  };
}

export type ConferenciaTelefone = { ok: true; cliente: ClienteDTO | null } | { ok: false };

/**
 * Antes de preencher a ficha: este telefone já é de alguém desta loja? Compara o número
 * normalizado (com ou sem 55 e máscara), a mesma leitura que barra a gravação repetida.
 */
export async function conferirTelefoneCliente(storeId: string, telefone: string, ignorarId?: string): Promise<ConferenciaTelefone> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const sinal = toPhoneSignal(telefone);
  if (!sinal.present) return { ok: true, cliente: null };
  const r = await consultarClientesSql({ storeId, q: sinal.digits, page: 1, pageSize: 20 });
  if (!r.ok) return { ok: false };
  const achado = r.rows.find((c) => {
    if (c.id === ignorarId) return false;
    const outro = toPhoneSignal(c.phone);
    return outro.present && outro.digits === sinal.digits;
  });
  return { ok: true, cliente: achado ? clienteRegistroDTO(achado, achado.totalGasto, fmtDataBR(achado.ultimaCompra)) : null };
}

export type FichaClienteResultado =
  | { ok: true; cliente: ClienteDTO; clienteDesde: string; extras: ClienteExtras; ficha: LeituraFicha }
  | { ok: false; message: string };

/**
 * Ficha de um cliente: dados completos, dívida, crédito, Clube e histórico numa leitura só.
 * RG, fiado e observações financeiras saem do servidor apenas por aqui e por `lerExtrasCliente`.
 */
export async function lerFichaCliente(storeId: string, clienteId: string): Promise<FichaClienteResultado> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "hub");
  storeId = gate.storeId;
  const id = typeof clienteId === "string" ? clienteId.trim() : "";
  if (!id || !canReadClientRegister(gate.session, storeId)) return { ok: false, message: "Cliente não encontrado." };
  try {
    const [lista, linha] = await Promise.all([
      consultarClientesSql({ storeId, clienteId: id, page: 1, pageSize: 10 }),
      prisma.cliente.findFirst({ where: { id, storeId }, select: { id: true, name: true, document: true, tags: true, createdAt: true } }),
    ]);
    if (!lista.ok) return { ok: false, message: "Não foi possível abrir o cliente. Tente novamente." };
    const c = lista.rows[0];
    if (!c || !linha) return { ok: false, message: "Cliente não encontrado." };
    const dto = clienteRegistroDTO(c, c.totalGasto, fmtDataBR(c.ultimaCompra));
    return {
      ok: true, clienteDesde: fmtDataBR(linha.createdAt), extras: lerExtras(linha.tags),
      cliente: { ...dto, tags: etiquetasComMarcas(linha.tags, dto.tags) },
      ficha: await lerFichaDoCliente(storeId, linha),
    };
  } catch {
    console.error("[lerFichaCliente] operation_failed");
    return { ok: false, message: "Não foi possível abrir o cliente. Tente novamente." };
  }
}

export type OpcoesFichaCliente = { tecnicos: string[]; carteiras: { id: string; nome: string }[] };
export type ExtrasClienteResultado = { ok: true; extras: ClienteExtras; tags: string[]; opcoes: OpcoesFichaCliente } | { ok: false };

/** Campos da ficha que a lista não carrega, e as opções da loja para preenchê-los. `null` = cliente novo. */
export async function lerExtrasCliente(storeId: string, clienteId: string | null): Promise<ExtrasClienteResultado> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "hub");
  storeId = gate.storeId;
  if (!canReadClientRegister(gate.session, storeId)) return { ok: false };
  try {
    const [linha, tecnicos, carteiras] = await Promise.all([
      clienteId === null ? null : prisma.cliente.findFirst({ where: { id: String(clienteId), storeId }, select: { tags: true } }),
      prisma.tecnico.findMany({ where: { storeId, active: true }, select: { name: true }, orderBy: { name: "asc" }, take: 200 }),
      prisma.carteiraFinanceira.findMany({ where: leituraEmpresaWhere(storeId, { ativo: true }), select: { id: true, nome: true }, orderBy: { nome: "asc" }, take: 100 }),
    ]);
    if (clienteId !== null && !linha) return { ok: false };
    return {
      ok: true, extras: lerExtras(linha?.tags), tags: etiquetasComMarcas(linha?.tags, extractClienteLabels(linha?.tags)),
      opcoes: { tecnicos: [...new Set(tecnicos.map((t) => t.name.trim()).filter(Boolean))], carteiras },
    };
  } catch {
    console.error("[lerExtrasCliente] operation_failed");
    return { ok: false };
  }
}

export async function listClientes(storeId: string): Promise<ClienteDTO[]> {
  await requireModuleAction(storeId, "sharedCatalog")

  const gate = await requireCadastrosActionAccess(storeId, "shared");
  storeId = gate.storeId;
  try {
    if (!canReadClientRegister(gate.session, storeId)) {
      const rows = await prisma.cliente.findMany({ where: { storeId }, select: CLIENT_LOOKUP_SELECT, take: 50 });
      return rows.map(clienteConsultaDTO);
    }
    const rows = await prisma.cliente.findMany({
      select: CLIENT_REGISTER_SELECT,
      where: { storeId },
      orderBy: { updatedAt: "desc" },
      take: 500,
    });

    // Agrega totalGasto em paralelo: OS concluídas + Vendas concluídas vinculadas por clienteId.
    // Vendas sem clienteId (GestaoClick importadas ou consumidor final) não entram na soma.
    // Não há dupla contagem: OS e Venda são entidades distintas sem FK cruzada entre si.
    let totalPorCliente = new Map<string, number>();
    try {
      const [osTotals, vendaTotals] = await Promise.all([
        // OS Pronto ou Entregue por cliente
        prisma.ordemServico.groupBy({
          by: ["clienteId"],
          where: {
            storeId,
            clienteId: { not: null },
            status: { in: [StatusOrdemServico.Pronto, StatusOrdemServico.Entregue] },
          },
          _sum: { valorTotal: true },
        }),
        // Vendas concluídas com clienteId preenchido
        prisma.venda.groupBy({
          by: ["clienteId"],
          where: {
            storeId,
            clienteId: { not: null },
            status: "concluida",
          },
          _sum: { total: true },
        }),
      ]);

      const totais = new Map<string, number>();

      for (const r of osTotals) {
        if (r.clienteId) {
          totais.set(r.clienteId, (totais.get(r.clienteId) ?? 0) + Number(r._sum.valorTotal ?? 0));
        }
      }
      for (const r of vendaTotals) {
        if (r.clienteId) {
          totais.set(r.clienteId, (totais.get(r.clienteId) ?? 0) + Number(r._sum.total ?? 0));
        }
      }

      totalPorCliente = totais;
    } catch {
      // fallback silencioso: usa totalSpent estático do banco
    }

    return rows.map((c) =>
      clienteRegistroDTO(c, totalPorCliente.get(c.id) ?? Number(c.totalSpent ?? 0), fmtDateISO(c.lastPurchaseAt)),
    );
  } catch (err) {
    console.error("[listClientes] operation_failed");
    return [];
  }
}

class ClientActionError extends Error {}

function mapClientWriteFailureToActionError(result: Extract<ClientWriteResult, { ok: false }>): Error {
  return new ClientActionError(clientWriteImportMessage(result));
}

export async function createCliente(
  storeId: string,
  input: {
    nome: string;
    tipo: ClienteKind;
    documento?: string;
    telefone?: string;
    email?: string;
    cidade?: string;
    /** Array legado de labels OU objeto estruturado (`{labels, address, ...}`). */
    tags?: string[] | Record<string, unknown>;
    active?: boolean;
  },
  /**
   * OPS-V3-A3 · D-AR-CLIENTE — chave de idempotência do fluxo chamador (Atendimento
   * Rápido: loja + operacaoId). Reenvio da mesma operação devolve o mesmo cliente.
   */
  opcoes?: { idempotencyKey?: string },
): Promise<{ id: string }> {
  await requireModuleAction(storeId, "sharedCatalog")

  const gate = await requireCadastrosActionAccess(storeId, "shared");
  const principal = cadastrosAuditPrincipalFromSession(gate.session);
  const idempotencyKey = typeof opcoes?.idempotencyKey === "string" ? opcoes.idempotencyKey : undefined;
  try {
    const result = await createClient(
      { storeId: gate.storeId, principal },
      {
        nome: input.nome,
        tipo: input.tipo,
        documento: input.documento,
        telefone: input.telefone,
        email: input.email,
        cidade: input.cidade,
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      } as ClientWriteInput,
      idempotencyKey !== undefined ? { idempotencyKey } : undefined,
    );
    if (!result.ok) throw mapClientWriteFailureToActionError(result);
    revalidatePath("/dashboard/cadastros-v2");
    return { id: result.id };
  } catch (err) {
    console.error("[createCliente] operation_failed");
    throw err instanceof ClientActionError ? err : new Error("Falha ao criar cliente. Tente novamente.");
  }
}

export async function updateCliente(
  storeId: string,
  id: string,
  patch: Partial<{
    nome: string;
    tipo: ClienteKind;
    documento: string;
    telefone: string;
    email: string;
    cidade: string;
    /**
     * Aceita o array legado (UI antiga) ou o objeto estruturado
     * (`{labels, address, operational, ...}`). Os campos não enviados
     * dentro do objeto são preservados pelo caller — esta camada apenas
     * persiste o JSON recebido como está.
     */
    tags: string[] | Record<string, unknown>;
    active: boolean;
  }>
): Promise<void> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "hub");
  const principal = cadastrosAuditPrincipalFromSession(gate.session);
  try {
    const input: ClientWriteInput = {};
    if (patch.nome !== undefined) input.nome = patch.nome;
    if (patch.tipo !== undefined) input.tipo = patch.tipo;
    if (patch.documento !== undefined) input.documento = patch.documento;
    if (patch.telefone !== undefined) input.telefone = patch.telefone;
    if (patch.email !== undefined) input.email = patch.email;
    if (patch.cidade !== undefined) input.cidade = patch.cidade;
    if (patch.tags !== undefined) input.tags = patch.tags;
    if (patch.active !== undefined) input.active = patch.active;

    const result = await updateClient({ storeId: gate.storeId, principal }, id, input, { tagsMode: "editor" });
    if (!result.ok) throw mapClientWriteFailureToActionError(result);
    revalidatePath("/dashboard/cadastros-v2");
  } catch (err) {
    console.error("[updateCliente] operation_failed");
    throw err instanceof ClientActionError ? err : new Error("Falha ao atualizar cliente. Tente novamente.");
  }
}

function produtoMetadataRecord(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

export async function listProdutos(storeId: string, opts?: { q?: string }): Promise<ProdutoDTO[]> {
  await requireModuleAction(storeId, "sharedCatalog")

  const acesso = await requireCadastrosActionAccess(storeId, "shared");
  storeId = acesso.storeId;
  // SEC-02 (C6): catálogo compartilhado (Operações) sem custo/margem para quem não tem `verCustos`.
  // O custo continua gravado certo: os writers da OS completam o custo da peça pelo cadastro.
  const verCustos = getPermissionsFromSession(acesso.session, storeId).operacoes.verCustos;
  const q = opts?.q?.trim();
  try {
    const rows = await prisma.produto.findMany({
      where: {
        storeId,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" as const } },
                { sku: { contains: q, mode: "insensitive" as const } },
                { barcode: { contains: q, mode: "insensitive" as const } },
                { category: { contains: q, mode: "insensitive" as const } },
                { brand: { contains: q, mode: "insensitive" as const } },
                { supplierName: { contains: q, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: 1000,
      select: {
        id: true,
        name: true,
        sku: true,
        barcode: true,
        category: true,
        brand: true,
        supplierName: true,
        stock: true,
        price: true,
        precoCusto: true,
        warrantyDays: true,
        active: true,
        metadata: true,
      },
    });
    return rows.map((p) => {
      const preco = Number(p.price ?? 0);
      const custo = Number(p.precoCusto ?? 0);
      const margem = preco > 0 ? ((preco - custo) / preco) * 100 : 0;
      const status =
        !p.name || !p.category || preco <= 0
          ? ("Incompleto" as const)
          : p.active
            ? ("Ativo" as const)
            : ("Inativo" as const);
      return {
        id: p.id,
        nome: p.name,
        sku: p.sku ?? "—",
        barras: p.barcode ?? "",
        categoria: p.category ?? "—",
        marca: p.brand || "—",
        fornecedor: p.supplierName || "—",
        estoque: p.stock ?? 0,
        custo: verCustos ? custo : 0,
        preco,
        margem: verCustos && Number.isFinite(margem) ? Number(margem.toFixed(1)) : 0,
        garantia: p.warrantyDays ?? 0,
        status,
        metadata: produtoMetadataRecord(p.metadata),
      };
    });
  } catch (e) {
    // Hardening: em produção, se o banco estiver em versão parcial (colunas/tabelas divergentes),
    // evita quebrar o render e tenta um select mínimo.
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[cadastros:listProdutos]", msg);

    const legacyRows = await withPrismaSafe(
      (db) =>
        db.produto.findMany({
          where: {
            storeId,
            ...(q
              ? {
                  OR: [
                    { name: { contains: q, mode: "insensitive" as const } },
                    { sku: { contains: q, mode: "insensitive" as const } },
                    { barcode: { contains: q, mode: "insensitive" as const } },
                    { category: { contains: q, mode: "insensitive" as const } },
                  ],
                }
              : {}),
          },
          orderBy: { updatedAt: "desc" },
          take: 1000,
          select: {
            id: true,
            name: true,
            sku: true,
            barcode: true,
            category: true,
            stock: true,
            price: true,
            precoCusto: true,
            updatedAt: true,
          },
        }),
      [],
    );

    return legacyRows.map((p) => {
      const preco = Number(p.price ?? 0);
      const custo = Number(p.precoCusto ?? 0);
      const margem = preco > 0 ? ((preco - custo) / preco) * 100 : 0;
      const status = !p.name || !p.category || preco <= 0 ? ("Incompleto" as const) : ("Ativo" as const);
      return {
        id: p.id,
        nome: p.name,
        sku: p.sku ?? "—",
        barras: p.barcode ?? "",
        categoria: p.category ?? "—",
        marca: "—",
        fornecedor: "—",
        estoque: p.stock ?? 0,
        custo: verCustos ? custo : 0,
        preco,
        margem: verCustos && Number.isFinite(margem) ? Number(margem.toFixed(1)) : 0,
        garantia: 0,
        status,
        metadata: null,
      };
    });
  }
}
/**
 * `batchId` do lote de produtos mais recente da loja. Base do filtro
 * "Última importação" e do destaque na listagem. `null` quando a loja nunca
 * importou produtos por planilha.
 *
 * Delega para a camada única de SQL. O fallback anterior (varrer os 200 produtos
 * mais recentes via Prisma) foi removido: ele podia devolver um lote DIFERENTE do
 * mais recente e o filtro "Última importação" mentia sem avisar. Falha aqui é
 * propagada para o chamador decidir — ver `listProdutosPaginado`.
 */
export async function getUltimoBatchProdutos(storeId: string): Promise<string | null> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  return resolverUltimoBatchProdutos(storeId);
}

/**
 * Resultado da listagem paginada.
 *
 * `erroFiltros` presente = a consulta NÃO pôde ser respondida. Nesse caso `produtos` é
 * vazio e `total` é 0 de propósito: a UI mostra o erro e mantém os filtros selecionados,
 * em vez de exibir o catálogo inteiro como se o filtro tivesse sido aplicado (F-02).
 */
export type ListagemProdutosResultado = {
  produtos: ProdutoDTO[];
  total: number;
  erroFiltros?: ErroFiltrosProdutos;
};

// ─── Listagem paginada (CadastrosHub → ProdutosPanel) ───────────────────────
// Os demais callers (osStore, executor, api/estoque) continuam usando
// `listProdutos` (retorna ProdutoDTO[]) e não foram alterados.
// Consulta ÚNICA em `lib/cadastros/produtos-listagem-sql` (página + total no mesmo
// WHERE) e suporta 5000+ produtos.
export async function listProdutosPaginado(
  storeId: string,
  opts?: {
    q?: string;
    page?: number;
    pageSize?: number;
    filters?: {
      status?: string;
      estoque?: string;
      preco?: string;
      /** "baixa" = margem acima de zero e abaixo de 20%. */
      margem?: string;
      fornecedor?: string;
      categoria?: string;
      marca?: string;
      /**
       * Filtros de importação (Parte 11). Todos server-side — a paginação e a busca
       * continuam no banco inteiro.
       *
       * `importacao`: "ultimoLote" | "hoje" | "pendenteRevisao" | "revisado"
       *               | "semBarcode" | "skuSintetico" | "semNcm" | "semCest"
       */
      importacao?: string;
      /** Recorte por lote específico. */
      batchId?: string;
      /** Nome exato do fornecedor gravado em `supplierName`. */
      fornecedorNome?: string;
    };
    orderBy?: {
      field: string;
      direction: "asc" | "desc";
    };
    /** A tela pede a foto de capa; a exportação não precisa dela. */
    comFoto?: boolean;
  },
): Promise<ListagemProdutosResultado> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const filtros: ProdutosListagemFiltros = opts?.filters ?? {};
  const importacao = normalizarFiltroImportacao(filtros.importacao);

  // "Última importação" vira um recorte exato por `batchId`, resolvido antes da consulta
  // principal. Se a resolução falhar o filtro NÃO pode ser aplicado — devolver a listagem
  // sem ele mostraria o catálogo inteiro como se o recorte tivesse funcionado.
  let batchIdResolvido: string | null = null;
  if (importacao === "ultimoLote" && !(filtros.batchId ?? "").trim()) {
    try {
      batchIdResolvido = (await resolverUltimoBatchProdutos(storeId)) ?? "__sem_lote__";
    } catch (e) {
      console.error(
        "[cadastros:listProdutosPaginado] FILTROS_PRODUTOS_SQL_FALHOU (ultimoLote)",
        e instanceof Error ? e.message : String(e),
      );
      return {
        produtos: [],
        total: 0,
        erroFiltros: {
          codigo: "FILTROS_PRODUTOS_SQL_FALHOU",
          filtrosSolicitados: ["importacao:ultimoLote"],
          sqlState: null,
          mensagem: MENSAGEM_ERRO_FILTROS_PRODUTOS,
        },
      };
    }
  }

  const mapRow = (p: {
    id: string;
    name: string;
    sku: string | null;
    barcode: string | null;
    category: string | null;
    brand: string;
    supplierName: string;
    stock: number | null;
    price: number | null;
    precoCusto: number | null;
    warrantyDays: number | null;
    active: boolean;
    metadata: unknown;
  }): ProdutoDTO => {
    const preco = Number(p.price ?? 0);
    const custo = Number(p.precoCusto ?? 0);
    const margem = preco > 0 ? ((preco - custo) / preco) * 100 : 0;
    const status =
      !p.name || !p.category || preco <= 0
        ? ("Incompleto" as const)
        : p.active
          ? ("Ativo" as const)
          : ("Inativo" as const);
    return {
      id: p.id,
      nome: p.name,
      sku: p.sku ?? "—",
      barras: p.barcode ?? "",
      categoria: p.category ?? "—",
      marca: p.brand || "—",
      fornecedor: p.supplierName || "—",
      estoque: p.stock ?? 0,
      custo,
      preco,
      margem: Number.isFinite(margem) ? Number(margem.toFixed(1)) : 0,
      garantia: p.warrantyDays ?? 0,
      status,
      metadata: produtoMetadataRecord(p.metadata),
      importacao: resumoImportacaoProduto(p.metadata),
      skuSintetico: isSyntheticImportSku(p.sku),
    };
  };

  const resultado = await consultarProdutosSql({
    storeId,
    q: opts?.q,
    page: opts?.page ?? 1,
    pageSize: opts?.pageSize ?? 100,
    filters: filtros,
    orderBy: opts?.orderBy,
    batchIdResolvido,
  });

  // Fail-closed: filtro que não pôde ser aplicado devolve ERRO e ZERO linha. Não existe
  // mais o fallback que descartava `hoje`/`semNcm`/`semCest` e devolvia o catálogo
  // inteiro como se o filtro tivesse funcionado.
  if (!resultado.ok) return { produtos: [], total: 0, erroFiltros: resultado.erro };

  const produtos = resultado.rows.map(mapRow);
  if (opts?.comFoto && produtos.length > 0) {
    // Foto é apoio visual: se a leitura falhar, a lista continua valendo sem ela.
    const midias = await withPrismaSafe(
      (db) =>
        db.productMedia.findMany({
          where: { storeId, productId: { in: produtos.map((p) => p.id) } },
          select: { productId: true, url: true, isPrimary: true, type: true, createdAt: true },
        }),
      null,
    );
    if (midias) {
      // Loja sem fotos ligadas não é cobrada por foto: `foto` fica ausente em vez de null.
      const { lerFotosConfig } = await import("@/lib/cadastros/produto-ficha/fotos-storage");
      const semFoto = lerFotosConfig() ? null : undefined;
      const porProduto = new Map<string, typeof midias>();
      for (const midia of midias) porProduto.set(midia.productId, [...(porProduto.get(midia.productId) ?? []), midia]);
      for (const p of produtos) p.foto = pickPrimaryImage(porProduto.get(p.id) ?? []) ?? semFoto;
    }
  }
  return { produtos, total: resultado.total };
}

export type UpsertProdutoResult =
  | { ok: true; id: string }
  | {
      ok: false;
      type: "DUPLICATE_PRODUCT";
      field: "barcode" | "sku";
      message: string;
      produto?: ExistingProdutoLite;
    }
  | { ok: false; type: "VALIDATION_ERROR" | "NOT_FOUND" | "SAVE_ERROR"; message: string };

export type BarcodeLocalLookupResult =
  | { ok: false; status: "INVALID" | "ERROR"; message: string }
  | {
      ok: true;
      status: "FOUND";
      gtin: string;
      formato: GtinFormato;
      interno: boolean;
      produto: { id: string; nome: string; sku: string | null; barras: string | null; estoque: number; ativo: boolean };
    }
  | { ok: true; status: "NOT_FOUND"; gtin: string; formato: GtinFormato; interno: boolean };

/**
 * Consulta exclusivamente o cadastro da loja atual. Esta action não chama provedores,
 * serviços de IA ou qualquer endpoint externo.
 */
export async function lookupProdutoPorBarcodeLocal(
  storeId: string,
  rawBarcode: string,
): Promise<BarcodeLocalLookupResult> {
  await requireModuleAction(storeId, "catalog")

  storeId = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const validation = validarGtin(rawBarcode);
  if (!validation.valid) return { ok: false, status: "INVALID", message: validation.message };

  try {
    const produto = await prisma.produto.findFirst({
      where: { storeId, barcode: { in: validation.lookupCandidates } },
      select: { id: true, name: true, sku: true, barcode: true, stock: true, active: true },
    });
    if (!produto) {
      return {
        ok: true,
        status: "NOT_FOUND",
        gtin: validation.gtin,
        formato: validation.formato,
        interno: validation.interno,
      };
    }
    return {
      ok: true,
      status: "FOUND",
      gtin: validation.gtin,
      formato: validation.formato,
      interno: validation.interno,
      produto: {
        id: produto.id,
        nome: produto.name,
        sku: produto.sku,
        barras: produto.barcode,
        estoque: produto.stock,
        ativo: produto.active,
      },
    };
  } catch {
    return { ok: false, status: "ERROR", message: "Não foi possível consultar o cadastro local. Tente novamente." };
  }
}

/**
 * CAD-R2-006 — Mapeia o resultado estruturado do ProductWriteService para o
 * contrato legado da UI (`UpsertProdutoResult`). Mensagens já são amigáveis e
 * nunca expõem Prisma/P2002/stack/store de outra loja/PII.
 */
function mapProductWriteFailure(
  result: Extract<ProductWriteResult, { ok: false }>,
): Extract<UpsertProdutoResult, { ok: false }> {
  switch (result.code) {
    case "DUPLICATE":
      return {
        ok: false,
        type: "DUPLICATE_PRODUCT",
        field: result.field === "barcode" ? "barcode" : "sku",
        message: result.message,
        ...(result.produto ? { produto: result.produto } : {}),
      };
    case "VALIDATION":
      return { ok: false, type: "VALIDATION_ERROR", message: result.message };
    case "NOT_FOUND":
    case "CROSS_STORE":
      // Fail-closed sem oráculo entre lojas: cross-store vira o mesmo NOT_FOUND.
      return { ok: false, type: "NOT_FOUND", message: "Produto não encontrado." };
    case "UNTRUSTED_CONTEXT":
    case "PERSISTENCE":
    default:
      return {
        ok: false,
        type: "SAVE_ERROR",
        message: "Não foi possível salvar o produto. Tente novamente.",
      };
  }
}

export async function upsertProduto(
  storeId: string,
  input: {
    id?: string;
    nome: string;
    sku?: string;
    barras?: string;
    categoria?: string;
    marca?: string;
    fornecedor?: string;
    estoque?: number;
    custo?: number;
    preco?: number;
    garantia?: number;
    active?: boolean;
    metadata?: Record<string, unknown> | null;
    accessoryConfig?: unknown;
    /**
     * Chaves forward-compat (aliases EN, fiscal top-level, `catalogoAparelhos`
     * top-level). O service trata pelos contratos canônicos; chaves de
     * autoridade (`storeId`, `usuario`, `actor`, …) são ignoradas pelo service.
     */
    [key: string]: unknown;
  },
  /** Só na criação: número único da tentativa de salvar. O mesmo pedido repetido devolve o mesmo produto. */
  opcoes?: { idempotencyKey?: string },
): Promise<UpsertProdutoResult> {
  await requireModuleAction(storeId, "catalog")

  // CAD-R2-006: esta action é adapter fino. Autoridade real = gate (store) +
  // principal da sessão. Duplicate/metadata/fiscal/normalização/audit pertencem
  // ao ProductWriteService — nada disso é reduplicado aqui.
  const gate = await requireCadastrosActionAccess(storeId, "hub");
  const sid = gate.storeId;
  const principal = cadastrosAuditPrincipalFromSession(gate.session);
  const context = { storeId: sid, principal };

  const raw = (input ?? {}) as Record<string, unknown>;
  const productId = typeof raw.id === "string" ? raw.id.trim() : "";

  // Estoque explícito (quando presente) é validado fail-closed ANTES de
  // qualquer write. CREATE encaminha ao service (ledger atômico). UPDATE nunca
  // faz PATCH direto — compara com o saldo atual e, só se divergir, ajusta via
  // Stock/Ledger canônico. Ausente = não tocar (nunca zera/apaga por engano).
  const hasEstoque = raw.estoque !== undefined;
  let requestedStock: number | undefined;
  if (hasEstoque) {
    const n =
      typeof raw.estoque === "number" && Number.isFinite(raw.estoque)
        ? Math.trunc(raw.estoque)
        : NaN;
    if (!Number.isFinite(n) || n < 0) {
      return { ok: false, type: "VALIDATION_ERROR", message: 'Campo "estoque" inválido.' };
    }
    requestedStock = n;
  }

  if (!productId) {
    // CREATE — `estoque`/`stock` (quando > 0) vira entrada `cadastro` via
    // Stock/Ledger NA MESMA transação do service (produto + audit + ledger).
    const idempotencyKey = typeof opcoes?.idempotencyKey === "string" ? opcoes.idempotencyKey : undefined;
    const created = idempotencyKey === undefined
      ? await createProduct(context, raw as unknown as ProductWriteInput)
      : await createProduct(context, raw as unknown as ProductWriteInput, undefined, { idempotencyKey });
    if (!created.ok) return mapProductWriteFailure(created);
    revalidatePath("/dashboard/cadastros-v2");
    return { ok: true, id: created.id };
  }

  // Recusar intenção operacional incompatível antes de salvar campos comuns.
  if (hasEstoque) {
    let current: { stock: number | null; metadata: unknown } | null;
    try {
      current = await prisma.produto.findFirst({ where: { id: productId, storeId: sid }, select: { stock: true, metadata: true } });
    } catch {
      // Erro de banco/driver não é validação e não chega ao operador.
      return { ok: false, type: "SAVE_ERROR", message: "Não foi possível validar o saldo deste produto. Tente novamente." };
    }
    if (current && current.stock !== requestedStock) {
      try {
        assertProductCommercialSaleSupported(current.metadata);
      } catch (error) {
        return { ok: false, type: "VALIDATION_ERROR", message: error instanceof Error ? error.message : "Não foi possível validar o saldo deste produto." };
      }
    }
  }

  // UPDATE — strip de `estoque`/`stock`: o service bloqueia PATCH de saldo
  // (VALIDATION). Todo o resto (aliases PT/EN, metadata, fiscal, acessórios,
  // catalogoAparelhos) é encaminhado com presença preservada (PATCH-safe:
  // ausente = preserva, nunca apaga).
  const cadastral: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "estoque" || key === "stock" || key === "id") continue;
    cadastral[key] = value;
  }
  const updated = await updateProduct(
    context,
    productId,
    cadastral as unknown as ProductWriteInput,
  );
  if (!updated.ok) return mapProductWriteFailure(updated);

  if (!hasEstoque || requestedStock === undefined) {
    revalidatePath("/dashboard/cadastros-v2");
    return { ok: true, id: updated.id };
  }

  // O formulário de edição (ProductAIModal) já envia `estoque: undefined` em
  // edição (saldo somente leitura) e o toggle Ativar/Inativar não deve mover
  // saldo. Esta comparação impede ledger falso quando o caller reenvia o saldo
  // atual sem intenção de mudança. Mudança explícita real → ajuste canônico.
  let currentStock: number | null = null;
  let currentMetadata: unknown = null;
  try {
    const row = await prisma.produto.findFirst({
      where: { id: productId, storeId: sid },
      select: { stock: true, metadata: true },
    });
    currentStock = row ? (row.stock ?? 0) : null;
    currentMetadata = row?.metadata ?? null;
  } catch {
    currentStock = null;
  }
  if (currentStock === null || currentStock === requestedStock) {
    revalidatePath("/dashboard/cadastros-v2");
    return { ok: true, id: updated.id };
  }
  // O saldo pode ter mudado desde a pré-checagem (ex.: devolução concorrente):
  // nenhuma movimentação de produto por peso/declaração inválida passa por aqui.
  try {
    assertProductCommercialSaleSupported(currentMetadata);
  } catch (error) {
    return { ok: false, type: "VALIDATION_ERROR", message: error instanceof Error ? error.message : "Não foi possível validar o saldo deste produto." };
  }

  const ledger = await applyStockMutation(
    { storeId: sid, principal, source: PRODUCT_WRITE_AUDIT_SOURCE },
    {
      kind: "ajuste",
      produtoId: productId,
      novoSaldo: requestedStock,
      origem: "cadastro",
      motivo: "Ajuste de estoque via cadastro de produto",
    },
  );
  if (ledger.ok) {
    revalidatePath("/dashboard/cadastros-v2");
    return { ok: true, id: updated.id };
  }
  // Corrida: outro writer já levou o saldo ao valor pedido entre a leitura e o
  // ajuste — nada a ajustar, o cadastral já salvou. Trata como sucesso.
  if (ledger.code === "VALIDATION" && ledger.estoqueAntes === requestedStock) {
    revalidatePath("/dashboard/cadastros-v2");
    return { ok: true, id: updated.id };
  }
  // Cadastral salvou; só o ajuste falhou. Saldo permanece o anterior com ledger
  // intacto (sem incoerência estrutural). O operador rejunta pelo fluxo
  // Movimentar estoque. Mensagem do ledger já é amigável (sem Prisma/PII).
  return {
    ok: false,
    type: "SAVE_ERROR",
    message: ledger.message || "Não foi possível ajustar o estoque. Use Movimentar estoque para ajustar.",
  };
}

// ─── Conferência pós-importação por lote (Parte 9) ──────────────────────────
// Superfície de revisão do batch: carrega SOMENTE os produtos daquele
// `batchId` + `storeId`, lendo a proveniência de `metadata.importacao`.

export type ConferenciaProdutoDTO = {
  id: string;
  nome: string;
  barras: string;
  sku: string;
  /** `true` quando o SKU gravado ainda é resíduo de importador (linha-N / IMP-*). */
  skuSintetico: boolean;
  custo: number;
  preco: number;
  /** Margem bruta sobre o preço de venda (%). Não confundir com acréscimo sobre custo. */
  margemBruta: number;
  /** Acréscimo do preço sobre o custo (%) — markup. */
  acrescimoCusto: number;
  categoria: string;
  marca: string;
  fornecedor: string;
  ncm: string;
  cest: string;
  estoque: number;
  ativo: boolean;
  /** Ação registrada pela importação deste lote. */
  acaoImportacao: "criado" | "atualizado";
  matchPor: ProdutoImportMatch | null;
  statusRevisao: "pendente" | "revisado";
  revisadoEm: string | null;
  revisadoPor: string | null;
  linhaOrigem: number;
  estado: EstadoConferencia;
  /** Pendências que impedem a ativação (nome/categoria/preço). */
  pendencias: string[];
};

export type ConferenciaLoteDTO = {
  batchId: string;
  storeId: string;
  arquivo: string;
  importadoEm: string;
  fornecedor: { nome: string; documento: string } | null;
  documento: {
    tipo: "nfe" | "outro";
    numero: string;
    serie: string;
    chave: string;
    dataEmissao: string;
  } | null;
  produtos: ConferenciaProdutoDTO[];
  totais: {
    total: number;
    pendentes: number;
    revisados: number;
    incompletos: number;
    aptosAtivacao: number;
  };
};

const CONFERENCIA_SELECT = {
  id: true,
  name: true,
  sku: true,
  barcode: true,
  category: true,
  brand: true,
  supplierName: true,
  stock: true,
  price: true,
  precoCusto: true,
  active: true,
  metadata: true,
} as const;

function mapConferenciaRow(p: {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  category: string | null;
  brand: string;
  supplierName: string;
  stock: number | null;
  price: number | null;
  precoCusto: number | null;
  active: boolean;
  metadata: unknown;
}): ConferenciaProdutoDTO | null {
  const importacao = getImportacaoMetadata({ metadata: p.metadata });
  if (!importacao) return null;
  const lote = importacao.ultimoLote;

  const preco = Number(p.price ?? 0);
  const custo = Number(p.precoCusto ?? 0);
  const margemBruta = preco > 0 ? ((preco - custo) / preco) * 100 : 0;
  const acrescimoCusto = custo > 0 && preco > 0 ? ((preco - custo) / custo) * 100 : 0;
  const fiscal = getProdutoFiscal({ metadata: p.metadata });
  const aptidao = avaliarAptidaoAtivacao({ nome: p.name, categoria: p.category, preco });

  return {
    id: p.id,
    nome: p.name,
    barras: p.barcode ?? "",
    sku: p.sku ?? "",
    skuSintetico: isSyntheticImportSku(p.sku),
    custo,
    preco,
    margemBruta: Number(margemBruta.toFixed(1)),
    acrescimoCusto: Number(acrescimoCusto.toFixed(1)),
    categoria: p.category ?? "",
    marca: p.brand ?? "",
    fornecedor: p.supplierName ?? "",
    ncm: fiscal.ncm,
    cest: fiscal.cest,
    estoque: p.stock ?? 0,
    ativo: p.active,
    acaoImportacao: lote.acao === "atualizado" ? "atualizado" : "criado",
    matchPor: lote.matchPor,
    statusRevisao: lote.statusRevisao,
    revisadoEm: lote.revisadoEm,
    revisadoPor: lote.revisadoPor,
    linhaOrigem: lote.linhaOrigem,
    estado: estadoConferencia({
      statusRevisao: lote.statusRevisao,
      nome: p.name,
      categoria: p.category,
      preco,
    }),
    pendencias: aptidao.pendencias,
  };
}

/**
 * Carrega a conferência de um lote. O filtro por `batchId` usa o path JSON de
 * `metadata.importacao.ultimoLote.batchId`; se o banco não suportar o filtro, cai
 * para um recorte em memória dos produtos recentes da loja (nunca cruza lojas).
 */
export async function getConferenciaLote(
  storeId: string,
  batchId: string,
): Promise<ConferenciaLoteDTO | null> {
  await requireModuleAction(storeId, "catalog")

  const sid = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  const bid = (batchId ?? "").trim();
  if (!bid) return null;

  let rows: Array<Parameters<typeof mapConferenciaRow>[0]> = [];
  try {
    rows = await prisma.produto.findMany({
      where: {
        storeId: sid,
        metadata: { path: ["importacao", "ultimoLote", "batchId"], equals: bid },
      },
      orderBy: { name: "asc" },
      take: 2000,
      select: CONFERENCIA_SELECT,
    });
  } catch (e) {
    console.error("[cadastros:getConferenciaLote:jsonpath]", e instanceof Error ? e.message : String(e));
    const recentes = await withPrismaSafe(
      (db) =>
        db.produto.findMany({
          where: { storeId: sid },
          orderBy: { updatedAt: "desc" },
          take: 2000,
          select: CONFERENCIA_SELECT,
        }),
      [] as Array<Parameters<typeof mapConferenciaRow>[0]>,
    );
    rows = recentes.filter(
      (r) => getImportacaoMetadata({ metadata: r.metadata })?.ultimoLote.batchId === bid,
    );
  }

  const produtos = rows
    .map(mapConferenciaRow)
    .filter((p): p is ConferenciaProdutoDTO => p !== null)
    .sort((a, b) => a.linhaOrigem - b.linhaOrigem || a.nome.localeCompare(b.nome, "pt-BR"));

  if (produtos.length === 0) return null;

  const primeiro = getImportacaoMetadata({ metadata: rows[0]!.metadata })!.ultimoLote;

  return {
    batchId: bid,
    storeId: sid,
    arquivo: primeiro.arquivo,
    importadoEm: primeiro.importadoEm,
    fornecedor: primeiro.fornecedor,
    documento: primeiro.documento,
    produtos,
    totais: {
      total: produtos.length,
      pendentes: produtos.filter((p) => p.estado === "pendente").length,
      revisados: produtos.filter((p) => p.estado === "revisado").length,
      incompletos: produtos.filter((p) => p.estado === "incompleto").length,
      aptosAtivacao: produtos.filter((p) => p.pendencias.length === 0).length,
    },
  };
}

export type AplicarConferenciaResult =
  | {
      ok: true;
      atualizados: number;
      ativados: number;
      revisados: number;
      /** Itens que pediram ativação e foram recusados, com o motivo exibível. */
      naoAtivados: Array<{ id: string; motivo: string }>;
    }
  | { ok: false; message: string };

/**
 * Aplica as decisões da conferência em lote.
 *
 * Cada item traz explicitamente o que muda — a tela confirma antes de chamar.
 * `estoque` NUNCA é tocado aqui (movimentação é fluxo próprio, Parte 13).
 *
 * Ativação (F-05) exige, sem exceção: preço > 0, nome, categoria, ausência de conflito
 * de SKU/barcode na loja, e o produto pertencer a ESTA loja E a ESTE lote. Recusa não é
 * silenciosa — volta em `naoAtivados` com o motivo. "Marcar como revisado" NÃO ativa:
 * são duas decisões distintas e continuam separadas.
 */
export async function aplicarConferenciaLote(
  storeId: string,
  batchId: string,
  itens: Array<{
    id: string;
    /** Novo preço de venda. Omitir = não alterar. */
    preco?: number;
    /** Marcar/desmarcar revisão. Omitir = não alterar. */
    revisado?: boolean;
    /** Tentar ativar o produto. Ignorado se houver pendência. */
    ativar?: boolean;
  }>,
  opts?: { revisadoPor?: string },
): Promise<AplicarConferenciaResult> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "hub");
  const sid = gate.storeId;
  const bid = (batchId ?? "").trim();
  if (!bid) return { ok: false, message: "Loja ou lote não informado." };
  if (!Array.isArray(itens) || itens.length === 0) {
    return { ok: false, message: "Nenhum item para aplicar." };
  }
  if (itens.length > 1000) {
    return { ok: false, message: "Limite de 1000 itens por aplicação." };
  }

  const ids = [...new Set(itens.map((i) => (i.id ?? "").trim()).filter(Boolean))];
  if (ids.length === 0) return { ok: false, message: "Nenhum item válido." };

  // Escopo duplo: id ∈ lote E storeId da sessão. Nenhum produto de outra loja
  // ou de outro batch pode ser alterado por esta ação.
  const atuais = await prisma.produto.findMany({
    where: { id: { in: ids }, storeId: sid },
    select: {
      id: true,
      name: true,
      category: true,
      price: true,
      active: true,
      metadata: true,
      sku: true,
      barcode: true,
    },
  });
  const porId = new Map(atuais.map((p) => [p.id, p]));

  let atualizados = 0;
  let ativados = 0;
  let revisados = 0;
  const naoAtivados: Array<{ id: string; motivo: string }> = [];
  // `opts.revisadoPor` permanece no contrato público, mas não é o ator oficial.
  const revisadoPor = cadastrosAuditActorLabel(cadastrosAuditPrincipalFromSession(gate.session));

  for (const item of itens) {
    const atual = porId.get((item.id ?? "").trim());
    if (!atual) continue;
    const importacao = getImportacaoMetadata({ metadata: atual.metadata });
    if (!importacao || importacao.ultimoLote.batchId !== bid) continue;

    const data: Prisma.ProdutoUpdateInput = {};

    if (item.preco !== undefined) {
      const preco = Number(item.preco);
      if (!Number.isFinite(preco) || preco < 0) continue;
      data.price = preco;
    }

    const precoFinal = data.price !== undefined ? Number(data.price) : Number(atual.price ?? 0);

    if (item.ativar) {
      // Conflito de identidade DENTRO da loja: outro produto já usa este SKU/barcode.
      // Ativar assim quebraria o unique `storeId_sku`/`storeId_barcode` no PDV.
      const conflitos = await prisma.produto.count({
        where: {
          storeId: sid,
          id: { not: atual.id },
          OR: [
            ...(atual.sku ? [{ sku: atual.sku }] : []),
            ...(atual.barcode ? [{ barcode: atual.barcode }] : []),
          ],
        },
      });
      const temConflitoIdentidade =
        conflitos > 0 && Boolean(atual.sku || atual.barcode);

      const aptidao = avaliarAptidaoAtivacao({
        nome: atual.name,
        categoria: atual.category,
        preco: precoFinal,
        temConflitoIdentidade,
      });
      if (!aptidao.apto) {
        // Preço zero tem mensagem própria — é a pendência que o operador resolve na tela.
        naoAtivados.push({
          id: atual.id,
          motivo: !(precoFinal > 0)
            ? MENSAGEM_PRECO_OBRIGATORIO
            : aptidao.pendencias.join(" · "),
        });
      } else if (!atual.active) {
        data.active = true;
        data.status = "Ativo";
        ativados++;
      }
    }

    if (item.revisado !== undefined) {
      data.metadata = marcarLoteRevisado(atual.metadata, {
        revisadoPor,
        status: item.revisado ? "revisado" : "pendente",
      }) as Prisma.InputJsonValue;
      if (item.revisado) revisados++;
    }

    if (Object.keys(data).length === 0) continue;

    try {
      await prisma.produto.update({ where: { id: atual.id }, data });
      atualizados++;
    } catch (e) {
      console.error("[cadastros:aplicarConferenciaLote]", e instanceof Error ? e.message : String(e));
    }
  }

  revalidatePath("/dashboard/cadastros-v2");
  return { ok: true, atualizados, ativados, revisados, naoAtivados };
}

export type DeleteProdutoResult =
  | {
      ok: true;
      deleted: true;
      produto: { id: string; nome: string };
    }
  | {
      ok: false;
      reason: string;
      vinculos?: { osItens: number; listings: number; links: number };
      produto?: { id: string; nome: string };
    };

/**
 * Excluir produto físico. Bloqueia se houver vínculos operacionais (OS, marketplace),
 * forçando o usuário a inativar (badge Ativar/Inativar) em vez de apagar. Sem soft delete
 * separado — `Produto.active` já cobre isso.
 */
export async function deleteProduto(
  storeId: string,
  produtoId: string
): Promise<DeleteProdutoResult> {
  let sid: string;
  try {
    await requireModuleAction(storeId, "catalog")
    sid = (await requireCadastrosActionAccess(storeId, "hub")).storeId;
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "Não autorizado" };
  }
  if (!produtoId?.trim()) return { ok: false, reason: "ID inválido" };

  const produto = await prisma.produto.findFirst({
    where: { id: produtoId, storeId: sid },
    select: { id: true, name: true, metadata: true },
  });
  if (!produto) return { ok: false, reason: "Produto não encontrado nesta loja" };
  // Vestuário P02: produto com grade (marcador P01) nunca é excluído — as variações e o histórico dependem dele.
  if (productVariantIssue(produto.metadata)) {
    return {
      ok: false,
      reason: "Produto com grade de cor e tamanho não pode ser excluído. Desative-o em Cadastros › Grades e variações.",
      produto: { id: produto.id, nome: produto.name },
    };
  }

  // Marketplace listings usa `productId` (inconsistência histórica do schema). Links usa `produtoId`.
  const [osItens, listings, links] = await Promise.all([
    prisma.ordemServicoItem.count({ where: { produtoId } }),
    prisma.marketplaceListing.count({ where: { productId: produtoId } }),
    prisma.marketplaceProductLink.count({ where: { produtoId } }),
  ]);

  if (osItens + listings + links > 0) {
    return {
      ok: false,
      reason:
        "Produto vinculado a registros operacionais (OS, anúncios ou marketplace). Use o botão de status para Inativar em vez de excluir.",
      vinculos: { osItens, listings, links },
      produto: { id: produto.id, nome: produto.name },
    };
  }

  try {
    await prisma.produto.delete({ where: { id: produtoId } });
  } catch (e) {
    // FK permanente P03 (ou vínculo histórico concorrente). Sem consultar tabela P03:
    // este boundary também roda em Production antes de qualquer migration P03.
    const msg = e instanceof Error ? e.message : String(e ?? "");
    if ((e as { code?: string } | null)?.code === "P2003" || /P03_RESERVA_PERMANENTE/.test(msg)) {
      return { ok: false, reason: "Produto com identificadores permanentes ou vínculos históricos não pode ser excluído. Use o botão de status para Inativar.", produto: { id: produto.id, nome: produto.name } };
    }
    throw e;
  }
  revalidatePath("/dashboard/cadastros-v2");
  return { ok: true, deleted: true, produto: { id: produto.id, nome: produto.name } };
}

export async function listServicos(storeId: string): Promise<ServicoDTO[]> {
  await requireModuleAction(storeId, "service")

  const sid = await requireCadastrosStoreAccess(storeId);
  const rows = await prisma.servico.findMany({
    where: { storeId: sid },
    orderBy: { updatedAt: "desc" },
    take: LIMITE_LISTA_CADASTRO,
  });
  return rows.map((s) => ({
    id: s.id,
    nome: s.name,
    categoria: s.category || "—",
    tempo: s.avgTime || "—",
    custo: Number(s.cost ?? 0),
    preco: Number(s.price ?? 0),
    margem: Number(s.margin ?? 0),
    garantia: s.warrantyDays ?? 0,
    termo: s.terms || "",
    active: s.active,
    status: !s.active ? "Inativo" : (!s.name || !s.category || s.price <= 0 ? "Incompleto" : "Ativo"),
  }));
}

export async function upsertServico(
  storeId: string,
  input: {
    id?: string;
    nome: string;
    categoria?: string;
    tempo?: string;
    custo?: number;
    preco?: number;
    garantia?: number;
    termo?: string;
    active?: boolean;
  }
): Promise<{ id: string }> {
  await requireModuleAction(storeId, "service")

  const sid = await requireCadastrosStoreAccess(storeId);
  const atualServico = input.id
    ? await prisma.servico.findFirst({ where: { id: input.id, storeId: sid }, select: { id: true, name: true, category: true } })
    : null;
  const nome = nomeCadastroParaGravar(input.nome, "rotulo", atualServico?.name);
  if (!nome) throw new Error("Nome obrigatório");

  const preco = Number(input.preco ?? 0);
  const custo = Number(input.custo ?? 0);
  // Categoria vem da lista de CategoriaCadastro (nome canônico): não é reescrita aqui.
  const categoria = (input.categoria ?? "").trim();

  // Mesmo serviço = mesmo nome na mesma categoria ("Troca de tela" pode existir em
  // Celular e em Tablet). Só checa quando nome/categoria mudam (legado segue editável).
  const chaveServico = (s: { name: string; category: string }) => `${chaveNomeCadastro(s.category)}|${chaveNomeCadastro(s.name)}`;
  if (!atualServico || chaveServico(atualServico) !== chaveServico({ name: nome, category: categoria })) {
    const outros = await prisma.servico.findMany({ where: { storeId: sid }, select: { id: true, name: true, category: true } });
    const conflito = outros.find((s) => s.id !== input.id && chaveServico(s) === chaveServico({ name: nome, category: categoria }));
    if (conflito) throw new Error(`Já existe o serviço “${conflito.name}” nesta categoria.`);
  }
  const active = input.active ?? true;
  if (active && categoria) {
    const categoriaValida = await prisma.categoriaCadastro.findFirst({
      where: { storeId: sid, type: "servico", active: true, name: { equals: categoria, mode: "insensitive" } },
      select: { name: true },
    });
    if (!categoriaValida) throw new Error("Selecione uma categoria de serviço ativa");
  }
  const margin = preco > 0 ? ((preco - custo) / preco) * 100 : 0;

  const common = {
    name: nome,
    category: categoria,
    avgTime: (input.tempo ?? "").trim(),
    cost: custo,
    price: preco,
    margin: Number.isFinite(margin) ? Number(margin.toFixed(1)) : 0,
    warrantyDays: Math.max(0, Math.trunc(input.garantia ?? 0)),
    terms: (input.termo ?? "").trim(),
    active,
    status: !active ? "Inativo" : nome && categoria && preco > 0 ? "Ativo" : "Incompleto",
  } as const;

  if (input.id) {
    const existing = await prisma.servico.findFirst({ where: { id: input.id, storeId: sid }, select: { id: true } });
    if (!existing) throw new Error("Serviço não encontrado");
    const updated = await prisma.servico.update({
      where: { id: input.id },
      data: common,
      select: { id: true },
    });
    revalidatePath("/dashboard/cadastros-v2");
    return updated;
  }

  const created = await prisma.servico.create({
    data: { ...common, storeId: sid },
    select: { id: true },
  });
  revalidatePath("/dashboard/cadastros-v2");
  return created;
}

// ── Auditoria ─────────────────────────────────────────────────────────────────

export type AuditoriaItemDTO = {
  id: string
  acao: string
  entidade: string
  usuario: string
  data: string
  antes: string
  depois: string
  ip: string
}

// ── Histórico de importações ─────────────────────────────────────────────────
// Lê LogsAuditoria filtrando pelos eventos gerados pelo Importador Avançado
// (action começa com "import."). Não usa mock — se nada foi registrado, a aba
// "Histórico" mostra um empty state honesto.

export type ImportacaoAuditoriaDTO = {
  id: string;
  action: string;
  /** Tipo amigável: "Planilhas", "XML NF-e", "Outro". */
  tipo: string;
  /** "ok" | "erro" | "info" */
  status: "ok" | "erro" | "info";
  usuario: string;
  /** ISO timestamp para ordenação/exibição. */
  dataIso: string;
  /** Resumo curto pronto para exibir. */
  resumo: string;
  batchId: string | null;
  totais: {
    criados: number;
    atualizados: number;
    ignorados: number;
    erros: number;
  } | null;
  duracaoMs: number | null;
  porDominio: Record<string, { criados: number; atualizados: number; erros: number }> | null;
};

function parseImportacaoMetadata(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function listImportacoesAuditoria(limit = 50): Promise<ImportacaoAuditoriaDTO[]> {
  await requirePlatformAction()

  const { session } = await requireCadastrosActionSession("hub");
  if (!getEnterprisePermissions(session.user.role).auditoria) throw new Error("Sem permissão para auditoria.");
  try {
    const take = Math.min(Math.max(1, limit), 200);
    const rows = await prisma.logsAuditoria.findMany({
      where: { action: { startsWith: "import." } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const visiveis = rows.filter((r) => {
      const meta = parseImportacaoMetadata(r.metadata);
      const recStore = typeof meta.storeId === "string" ? meta.storeId : null;
      return canSeeCadastrosStoreRecord(session, recStore);
    }).slice(0, take);

    return visiveis.map((r) => {
      const meta = parseImportacaoMetadata(r.metadata);
      const isXml = r.action.includes("xml");
      const isErro = r.action.endsWith(".erro") || r.action.endsWith("_erro");
      const tipo = isXml ? "XML NF-e" : r.action.startsWith("import.planilha") || r.action === "import.advanced" ? "Planilhas" : "Outro";
      const totais =
        meta.totais && typeof meta.totais === "object" && !Array.isArray(meta.totais)
          ? {
              criados: Number((meta.totais as Record<string, unknown>).criados ?? 0),
              atualizados: Number((meta.totais as Record<string, unknown>).atualizados ?? 0),
              ignorados: Number((meta.totais as Record<string, unknown>).ignorados ?? 0),
              erros: Number((meta.totais as Record<string, unknown>).erros ?? 0),
            }
          : null;
      const porDominioRaw = meta.porDominio;
      const porDominio =
        porDominioRaw && typeof porDominioRaw === "object" && !Array.isArray(porDominioRaw)
          ? (porDominioRaw as Record<string, { criados: number; atualizados: number; erros: number }>)
          : null;
      return {
        id: r.id,
        action: r.action,
        tipo,
        status: isErro ? "erro" : totais && totais.erros > 0 ? "erro" : "ok",
        usuario: r.userLabel || "—",
        dataIso: r.createdAt.toISOString(),
        resumo: isErro ? "Importação com falhas. Consulte o lote autorizado." : "Importação registrada.",
        batchId: typeof meta.batchId === "string" ? (meta.batchId as string) : null,
        totais,
        duracaoMs: typeof meta.duracaoMs === "number" ? (meta.duracaoMs as number) : null,
        porDominio,
      };
    });
  } catch (err) {
    console.error("[listImportacoesAuditoria] operation_failed");
    return [];
  }
}

export async function listLogsAuditoriaCadastros(): Promise<AuditoriaItemDTO[]> {
  await requirePlatformAction()

  const { session } = await requireCadastrosActionSession("hub");
  if (!getEnterprisePermissions(session.user.role).auditoria) throw new Error("Sem permissão para auditoria.");
  const rows = await prisma.logsAuditoria.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
  })
  return rows.filter((r) => {
    let meta: Record<string, unknown> = {}
    try { if (r.metadata) meta = JSON.parse(r.metadata) } catch { /* ignore */ }
    const recStore = typeof meta.storeId === "string" ? meta.storeId : null
    return canSeeCadastrosStoreRecord(session, recStore)
  }).slice(0, 50).map((r) => {
    let meta: Record<string, unknown> = {}
    try { if (r.metadata) meta = JSON.parse(r.metadata) } catch { /* ignore */ }
    return {
      id: r.id,
      acao: r.action,
      entidade: r.action.startsWith("cliente.") ? "Cliente" : "Cadastro",
      usuario: r.userLabel,
      data: r.createdAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
      antes: "",
      depois: "Operação registrada; conteúdo pessoal omitido.",
      ip: r.source,
    }
  })
}

// ── Lojas ─────────────────────────────────────────────────────────────────────

export type LojaDTO = {
  id: string
  nome: string
  cnpj: string
  cidade: string
  ativa: boolean
}

export async function listLojasCadastros(): Promise<LojaDTO[]> {
  const { storeScope } = await requireCadastrosActionSession("shared");
  const rows = await prisma.store.findMany({
    where: storeScope === "all" ? undefined : { id: { in: storeScope } },
    orderBy: { id: "asc" },
    take: 50,
  })
  return rows.map((s) => {
    const addr =
      s.address && typeof s.address === "object" && !Array.isArray(s.address)
        ? (s.address as Record<string, unknown>)
        : null
    return {
      id: s.id,
      nome: s.name || s.id,
      cnpj: s.cnpj,
      cidade: (addr?.cidade as string) ?? (addr?.city as string) ?? "",
      ativa: true,
    }
  })
}

// ── Lookup externo por código de barras (GOAL 004A · CAD-R2-015) ─────────────
// Camada server-side: contrato + orquestrador + adapters, governados por
// lib/cadastros/provider-governance (fonte única de status/capabilities).
// Não salva produto (sugestão revisável; write boundary continua upsertProduto),
// não altera metadata, não altera UI.
// Código interno 20–29 nunca vai a provedor externo (D08).

export type ResolverCodigoBarrasResult =
  | { ok: false; status: "INVALID"; message: string }
  | {
      ok: true;
      status: "INTERNO";
      gtin: string;
      formato: GtinFormato;
      mensagem: string;
      tentativas: TentativaLookup[];
    }
  | {
      ok: true;
      status: "encontrado";
      provedor: ProvedorId;
      dados: ProdutoNormalizado;
      tentativas: TentativaLookup[];
    }
  | { ok: true; status: "nao_encontrado"; tentativas: TentativaLookup[] }
  | {
      ok: true;
      status: "limite_excedido";
      tentativas: TentativaLookup[];
      resetEm?: string;
    }
  | {
      ok: true;
      status: "erro_config";
      mensagem: string;
      tentativas: TentativaLookup[];
    }
  | { ok: true; status: "erro"; tentativas: TentativaLookup[] };

function mapearResultadoCadeia(resultado: ResultadoCadeia): ResolverCodigoBarrasResult {
  switch (resultado.status) {
    case "encontrado":
      return {
        ok: true,
        status: "encontrado",
        provedor: resultado.provedor,
        dados: resultado.dados,
        tentativas: resultado.tentativas,
      };
    case "nao_encontrado":
      return { ok: true, status: "nao_encontrado", tentativas: resultado.tentativas };
    case "limite_excedido":
      return {
        ok: true,
        status: "limite_excedido",
        tentativas: resultado.tentativas,
        resetEm: resultado.resetEm?.toISOString(),
      };
    case "erro_config":
      return {
        ok: true,
        status: "erro_config",
        mensagem: resultado.mensagem,
        tentativas: resultado.tentativas,
      };
    case "erro":
      return { ok: true, status: "erro", tentativas: resultado.tentativas };
  }
}

/**
 * Resolve um código de barras contra a cadeia de provedores externos (GOAL 004A).
 *
 * - Valida GTIN via helper do GOAL 003.
 * - Recusa código inválido.
 * - Recusa prefixo interno 20–29 para lookup externo (resposta honesta sem tentativa).
 * - Chama o orquestrador pluggable; retorna resultado + tentativas.
 * - Não salva produto; não altera metadata; não altera UI.
 * - Chaves de API ficam server-side; nunca vão ao client/bundle/logs.
 */
export async function resolverCodigoBarras(
  _storeId: string,
  rawBarcode: string,
): Promise<ResolverCodigoBarrasResult> {
  await requireModuleAction(_storeId, "catalog")

  await requireCadastrosActionAccess(_storeId, "hub");
  const classificacao = classificarBarcode(rawBarcode);
  if (classificacao.tipo === "INVALID") {
    return { ok: false, status: "INVALID", message: classificacao.message };
  }

  if (classificacao.tipo === "INTERNO") {
    return {
      ok: true,
      status: "INTERNO",
      gtin: classificacao.gtin,
      formato: classificacao.formato,
      mensagem: classificacao.mensagem,
      tentativas: [],
    };
  }

  const env = lerEnvBarcode();
  const { resultado } = await resolverCodigoBarrasCore(env, {
    criarProvedor: fabricaProvedorPadrao,
    memo: memoLookupGlobal,
  }, classificacao.gtin);

  return mapearResultadoCadeia(resultado);
}


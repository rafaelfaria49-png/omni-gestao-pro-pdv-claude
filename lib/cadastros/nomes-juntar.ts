/**
 * Juntar nomes repetidos de categoria, marca, fornecedor e serviço.
 *
 * O produto guarda o NOME (texto), não um vínculo: corrigir só a lista deixaria os produtos
 * com o nome antigo. Aqui as duas pontas mudam na MESMA transação, e o que cada registro
 * tinha antes fica no registro de auditoria, que é de onde sai o "Desfazer".
 * Nada é apagado: nome que sai da lista fica inativo.
 */
import "server-only"
import { prisma } from "@/lib/prisma"
import { cadastrosAuditLogFields, type CadastrosAuditPrincipal } from "@/lib/cadastros/cadastros-audit-principal"
import { chaveNomeCadastro, limparTextoCadastro, padronizarNomeCadastro } from "@/lib/cadastros/nome-cadastro"
import type { NomeEmUso } from "@/lib/cadastros/nomes-parecidos"
import { updateProductTx, type ProductWriteTx } from "@/lib/cadastros/product-write-service"
import type { Prisma } from "@/generated/prisma"

export const TIPOS_DE_NOME = ["categoria", "marca", "fornecedor", "servico"] as const
export type TipoNome = (typeof TIPOS_DE_NOME)[number]
/** `grupo` (só categoria): grupo do Clube escolhido para o nome final; `null` = sem cashback, escolhido pela pessoa. */
export type TrocaDeNome = { de: string[]; para: string; grupo?: string | null }
export type JuncaoFeita = { id: string; tipo: TipoNome; quando: string; quem: string; trocas: TrocaDeNome[]; registros: number; desfeita: boolean }
export type ResultadoNomes = { ok: true; registros: number } | { ok: false; message: string }

const JUNTOU = "cadastro.nomes_juntados"
const DESFEZ = "cadastro.nomes_desfeitos"
const FONTE = "cadastros-nomes"
const MAX_TROCAS = 100
const MAX_REGISTROS = 3000
/** Lojas grandes gravam centenas de produtos de uma vez; o padrão do Prisma é 5 s. */
const TRANSACAO = { maxWait: 10_000, timeout: 110_000 }

type Contexto = { storeId: string; principal: CadastrosAuditPrincipal | null }
type Tx = Prisma.TransactionClient
type LinhaLista = { id: string; name: string; active: boolean }
type Registro = {
  tipo: TipoNome; trocas: TrocaDeNome[]
  itens: Array<{ id: string; antes: string; depois: string }>
  /** `antes: null` = criado pela junção; desfazer deixa inativo. */
  lista: Array<{ id: string; antes: { name: string; active: boolean } | null }>
}

class NomesInvalidos extends Error {}

const CAMPO = { categoria: "category", marca: "brand", fornecedor: "supplierName" } as const

/** Em uso nos produtos (ou serviços) + lista ativa, com quantos registros usam cada grafia exata. */
export async function listarNomesEmUso(storeId: string): Promise<Record<TipoNome, NomeEmUso[]>> {
  const [categorias, marcas, fornecedores, servicos, listaCategorias, listaMarcas, listaFornecedores] = await Promise.all([
    prisma.produto.groupBy({ by: ["category"], where: { storeId, category: { not: null } }, _count: { _all: true } }),
    prisma.produto.groupBy({ by: ["brand"], where: { storeId, brand: { not: "" } }, _count: { _all: true } }),
    prisma.produto.groupBy({ by: ["supplierName"], where: { storeId, supplierName: { not: "" } }, _count: { _all: true } }),
    prisma.servico.groupBy({ by: ["category"], where: { storeId, category: { not: "" } }, _count: { _all: true } }),
    prisma.categoriaCadastro.findMany({ where: { storeId, active: true, type: { in: ["produto", "servico"] } }, select: { name: true, type: true } }),
    prisma.marcaCadastro.findMany({ where: { storeId, active: true }, select: { name: true } }),
    prisma.fornecedor.findMany({ where: { storeId, active: true }, select: { name: true } }),
  ])
  const unir = (uso: Array<[string | null, number]>, lista: Array<{ name: string }>): NomeEmUso[] => {
    const nomes = new Map<string, NomeEmUso>()
    for (const [nome, total] of uso) if (nome && limparTextoCadastro(nome)) nomes.set(nome, { nome, total, cadastrado: false })
    for (const { name } of lista) nomes.set(name, { nome: name, total: nomes.get(name)?.total ?? 0, cadastrado: true })
    return [...nomes.values()]
  }
  return {
    categoria: unir(categorias.map((c) => [c.category, c._count._all]), listaCategorias.filter((c) => c.type === "produto")),
    marca: unir(marcas.map((c) => [c.brand, c._count._all]), listaMarcas),
    fornecedor: unir(fornecedores.map((c) => [c.supplierName, c._count._all]), listaFornecedores),
    servico: unir(servicos.map((c) => [c.category, c._count._all]), listaCategorias.filter((c) => c.type === "servico")),
  }
}

/** Entrada do navegador: grafia exata em `de`, um destino por nome, sem repetição entre trocas. */
function lerTrocas(tipo: TipoNome, bruto: unknown): TrocaDeNome[] {
  if (!Array.isArray(bruto) || bruto.length === 0) throw new NomesInvalidos("Escolha pelo menos um nome para mudar.")
  if (bruto.length > MAX_TROCAS) throw new NomesInvalidos(`Faça até ${MAX_TROCAS} mudanças por vez.`)
  const vistos = new Set<string>()
  const trocas = bruto.map((t: Partial<TrocaDeNome> | null) => {
    const digitado = typeof t?.para === "string" ? t.para : ""
    const para = tipo === "categoria" || tipo === "servico" ? padronizarNomeCadastro(digitado, "rotulo") : limparTextoCadastro(digitado)
    if (!para) throw new NomesInvalidos("Informe como o nome deve ficar.")
    if (para.length > 120) throw new NomesInvalidos("O nome final precisa ter até 120 letras.")
    const de = [...new Set((Array.isArray(t?.de) ? t.de : []).filter((n): n is string => typeof n === "string" && n.trim() !== "" && n.length <= 300))]
    if (de.length === 0) throw new NomesInvalidos("Escolha pelo menos um nome para mudar.")
    for (const nome of de) {
      if (vistos.has(nome)) throw new NomesInvalidos(`“${nome}” aparece em duas mudanças. Deixe em uma só.`)
      vistos.add(nome)
    }
    return { de, para, ...(tipo === "categoria" && (t?.grupo === null || typeof t?.grupo === "string") ? { grupo: t.grupo } : {}) }
  })
  // A vira B e B vira C na mesma leva: o resultado dependeria da ordem.
  for (const t of trocas) {
    const chave = chaveNomeCadastro(t.para)
    if (trocas.some((o) => o !== t && o.de.some((nome) => chaveNomeCadastro(nome) === chave))) {
      throw new NomesInvalidos(`“${t.para}” fica em uma mudança e sai em outra. Faça uma de cada vez.`)
    }
  }
  return trocas
}

/** Mesmas operações nas três listas; o tipo da tabela muda, o contrato não. */
function listaDo(tx: Tx, tipo: TipoNome, storeId: string) {
  const select = { id: true, name: true, active: true } as const
  type Dados = { name?: string; active?: boolean }
  if (tipo === "marca") return {
    ler: () => tx.marcaCadastro.findMany({ where: { storeId }, select, orderBy: { createdAt: "asc" } }),
    mudar: (id: string, data: Dados) => tx.marcaCadastro.updateMany({ where: { id, storeId }, data }),
    criar: (name: string) => tx.marcaCadastro.create({ data: { storeId, name, type: "" }, select }),
  }
  if (tipo === "fornecedor") return {
    ler: () => tx.fornecedor.findMany({ where: { storeId }, select, orderBy: { createdAt: "asc" } }),
    mudar: (id: string, data: Dados) => tx.fornecedor.updateMany({ where: { id, storeId }, data }),
    criar: (name: string) => tx.fornecedor.create({ data: { storeId, name }, select }),
  }
  const type = tipo === "servico" ? "servico" : "produto"
  return {
    ler: () => tx.categoriaCadastro.findMany({ where: { storeId, type }, select, orderBy: { createdAt: "asc" } }),
    mudar: (id: string, data: Dados) => tx.categoriaCadastro.updateMany({ where: { id, storeId }, data }),
    criar: (name: string) => tx.categoriaCadastro.create({ data: { storeId, name, type }, select }),
  }
}

/** Deixa só o destino ativo na lista. Fornecedor tem CNPJ e contas ligadas: nenhum é inativado aqui. */
async function ajustarLista(tx: Tx, tipo: TipoNome, storeId: string, trocas: TrocaDeNome[]): Promise<Registro["lista"]> {
  const tabela = listaDo(tx, tipo, storeId)
  const linhas: LinhaLista[] = await tabela.ler()
  const mudancas = new Map<string, { name: string; active: boolean } | null>()
  const mudar = async (linha: LinhaLista, data: { name?: string; active?: boolean }) => {
    if (!mudancas.has(linha.id)) mudancas.set(linha.id, { name: linha.name, active: linha.active })
    await tabela.mudar(linha.id, data)
    Object.assign(linha, data)
  }
  for (const { de, para } of trocas) {
    const chave = chaveNomeCadastro(para)
    let destino = linhas.find((l) => l.name === para) ?? linhas.find((l) => chaveNomeCadastro(l.name) === chave)
      // Nome novo: a linha que já existia é renomeada e leva junto o que tem (CNPJ, contatos).
      ?? linhas.find((l) => l.active && de.includes(l.name))
    if (!destino) {
      destino = await tabela.criar(para)
      linhas.push(destino)
      mudancas.set(destino.id, null)
    } else if (!destino.active || destino.name !== para) await mudar(destino, { name: para, active: true })
    if (tipo === "fornecedor") continue
    const antigos = new Set([...de, para].map(chaveNomeCadastro))
    for (const linha of linhas) if (linha !== destino && linha.active && antigos.has(chaveNomeCadastro(linha.name))) await mudar(linha, { active: false })
  }
  return [...mudancas].map(([id, antes]) => ({ id, antes }))
}

/** Produto muda pelo gravador canônico (trava a linha e audita); serviço não tem gravador próprio. */
async function gravarNome(tx: Tx, ctx: Contexto, tipo: TipoNome, id: string, nome: string): Promise<boolean> {
  if (tipo === "servico") return (await tx.servico.updateMany({ where: { id, storeId: ctx.storeId }, data: { category: nome } })).count > 0
  const r = await updateProductTx(tx as unknown as ProductWriteTx, ctx, id, { [tipo]: nome })
  if (r.ok) return true
  if (r.code === "NOT_FOUND") return false
  throw new Error(`[nomes-juntar] ${r.code}`)
}

async function lerItens(tx: Tx, storeId: string, tipo: TipoNome, onde: { nomes: string[] } | { ids: string[] }): Promise<Array<{ id: string; nome: string }>> {
  const filtro = "ids" in onde ? { id: { in: onde.ids } } : {}
  if (tipo === "servico") {
    const linhas = await tx.servico.findMany({ where: { storeId, ...filtro, ...("nomes" in onde ? { category: { in: onde.nomes } } : {}) }, select: { id: true, category: true } })
    return linhas.map((l) => ({ id: l.id, nome: l.category }))
  }
  const campo = CAMPO[tipo]
  const linhas = await tx.produto.findMany({
    where: { storeId, ...filtro, ...("nomes" in onde ? { [campo]: { in: onde.nomes } } : {}) },
    select: { id: true, category: true, brand: true, supplierName: true },
    orderBy: { id: "asc" },
  })
  return linhas.map((l) => ({ id: l.id, nome: l[campo] ?? "" }))
}

async function auditar(tx: Tx, ctx: Contexto, action: string, frase: string, dados: object) {
  const audit = cadastrosAuditLogFields(ctx.principal, {})
  await tx.logsAuditoria.create({
    data: {
      action, userLabel: audit.userLabel, source: FONTE, detail: `${audit.userLabel} ${frase} na loja ${ctx.storeId}.`,
      // `storeId` vem primeiro: é por ele que o histórico desta loja é encontrado.
      metadata: JSON.stringify({ storeId: ctx.storeId, entidade: "NomeCadastro", ...dados, ...audit.actorMeta }),
    },
  })
}

const FALHOU = "Não foi possível mudar os nomes agora. Nada foi alterado. Tente de novo."
function resposta(e: unknown): ResultadoNomes {
  if (e instanceof NomesInvalidos) return { ok: false, message: e.message }
  console.error("[nomes-juntar] operation_failed:", e instanceof Error ? e.name : "unknown")
  return { ok: false, message: FALHOU }
}

/** `antes` roda com as trocas já conferidas e fora da transação; a mensagem que ele devolver cancela tudo. */
export async function juntarNomes(ctx: Contexto, tipo: TipoNome, entrada: unknown, antes?: (trocas: TrocaDeNome[]) => Promise<string | null>): Promise<ResultadoNomes> {
  try {
    const trocas = lerTrocas(tipo, entrada)
    const impedimento = await antes?.(trocas)
    if (impedimento) throw new NomesInvalidos(impedimento)
    const destino = new Map(trocas.flatMap((t) => t.de.map((nome) => [nome, t.para] as const)))
    return await prisma.$transaction(async (tx) => {
      const itens = (await lerItens(tx, ctx.storeId, tipo, { nomes: [...destino.keys()] }))
        .map((i) => ({ id: i.id, antes: i.nome, depois: destino.get(i.nome) ?? i.nome }))
        .filter((i) => i.antes !== i.depois)
      if (itens.length > MAX_REGISTROS) throw new NomesInvalidos(`São ${itens.length} registros de uma vez. Junte menos nomes por vez.`)
      const lista = await ajustarLista(tx, tipo, ctx.storeId, trocas)
      if (itens.length === 0 && lista.length === 0) throw new NomesInvalidos("Esses nomes já estão assim. Nada foi alterado.")
      const gravados: Registro["itens"] = []
      for (const item of itens) if (await gravarNome(tx, ctx, tipo, item.id, item.depois)) gravados.push(item)
      const registro: Registro = { tipo, trocas, itens: gravados, lista }
      await auditar(tx, ctx, JUNTOU, `juntou nomes de ${tipo} (${trocas.map((t) => `“${t.para}”`).join(", ").slice(0, 400)}; ${gravados.length} registros)`, registro)
      return { ok: true as const, registros: gravados.length }
    }, TRANSACAO)
  } catch (e) { return resposta(e) }
}

const daLoja = (storeId: string) => ({ startsWith: `{"storeId":${JSON.stringify(storeId)},` })
const lerMetadata = (texto: string | null): (Partial<Registro> & { juncaoId?: string }) | null => {
  try { return texto ? JSON.parse(texto) : null } catch { return null }
}

export async function listarJuncoes(storeId: string): Promise<JuncaoFeita[]> {
  const logs = await prisma.logsAuditoria.findMany({
    where: { action: { in: [JUNTOU, DESFEZ] }, metadata: daLoja(storeId) }, orderBy: { createdAt: "desc" }, take: 40,
  })
  const lidos = logs.map((log) => ({ log, dados: lerMetadata(log.metadata) }))
  const desfeitas = new Set(lidos.filter((l) => l.log.action === DESFEZ).map((l) => l.dados?.juncaoId))
  return lidos.flatMap(({ log, dados }) => log.action === JUNTOU && dados?.tipo && dados.trocas ? [{
    id: log.id, tipo: dados.tipo, quando: log.createdAt.toISOString(), quem: log.userLabel, trocas: dados.trocas,
    registros: dados.itens?.length ?? 0, desfeita: desfeitas.has(log.id),
  }] : []).slice(0, 10)
}

/** Só volta o que ainda está com o nome da junção: o que mudou depois é escolha mais nova. */
export async function desfazerJuncao(ctx: Contexto, id: string): Promise<ResultadoNomes> {
  try {
    return await prisma.$transaction(async (tx) => {
      const log = await tx.logsAuditoria.findFirst({ where: { id, action: JUNTOU, metadata: daLoja(ctx.storeId) }, select: { metadata: true } })
      const dados = lerMetadata(log?.metadata ?? null)
      if (!dados?.tipo || !dados.itens || !dados.lista) throw new NomesInvalidos("Não encontrei essa mudança nesta loja.")
      const repetida = await tx.logsAuditoria.findFirst({ where: { action: DESFEZ, metadata: { contains: `"juncaoId":${JSON.stringify(id)}` } }, select: { id: true } })
      if (repetida) throw new NomesInvalidos("Essa mudança já foi desfeita.")
      const { tipo, itens, lista } = dados
      const atuais = new Map((await lerItens(tx, ctx.storeId, tipo, { ids: itens.map((i) => i.id) })).map((i) => [i.id, i.nome]))
      let registros = 0
      for (const item of itens) if (atuais.get(item.id) === item.depois && await gravarNome(tx, ctx, tipo, item.id, item.antes)) registros += 1
      const tabela = listaDo(tx, tipo, ctx.storeId)
      const linhas: LinhaLista[] = await tabela.ler()
      for (const { id: linhaId, antes } of lista) {
        if (!antes) { await tabela.mudar(linhaId, { active: false }); continue }
        const ocupado = linhas.some((l) => l.id !== linhaId && l.name === antes.name)
        await tabela.mudar(linhaId, ocupado ? { active: antes.active } : antes)
      }
      await auditar(tx, ctx, DESFEZ, `desfez a junção de nomes de ${tipo} (${registros} registros)`, { juncaoId: id, tipo, registros })
      return { ok: true as const, registros }
    }, TRANSACAO)
  } catch (e) { return resposta(e) }
}

/**
 * Ambiente de demonstração para o App Review da Meta (GOAL 008).
 *
 * Provisiona, de forma idempotente, UMA empresa fictícia com dados sintéticos e UM usuário revisor
 * com permissões mínimas, num banco PostgreSQL EXCLUSIVO da demonstração. Nunca toca dados reais.
 *
 * Uso (sempre a partir da raiz do repositório):
 *   npx tsx scripts/meta-review/provision-demo-tenant.ts            # provisiona/atualiza
 *   npx tsx scripts/meta-review/provision-demo-tenant.ts --verify   # só confere isolamento (somente leitura)
 *
 * Variáveis (nunca há fallback para DATABASE_URL):
 *   META_REVIEW_DEMO_DATABASE_URL     banco exclusivo da demo (obrigatória)
 *   META_REVIEW_DEMO_CONFIRM_DB       nome exato do database, conferido com current_database() (obrigatória)
 *   META_REVIEW_REVIEWER_EMAIL        e-mail de login do revisor (obrigatória no provisionamento)
 *   META_REVIEW_REVIEWER_PASSWORD     senha do revisor (≥ 16 caracteres). Ausente ⇒ gerada e gravada em
 *   META_REVIEW_CREDENTIALS_OUT       arquivo FORA do repositório (obrigatória quando a senha é gerada)
 *   META_REVIEW_ROTATE_PASSWORD=1     troca a senha de um revisor já existente (padrão: mantém)
 *   META_REVIEW_TEST_PHONE_NUMBER_ID  opcional: número de TESTE da Meta a mapear para a loja demo
 *   META_REVIEW_TEST_WABA_ID          opcional: WABA de teste do número acima
 *   META_REVIEW_TEST_TOKEN_ENV_KEY    opcional: NOME da env com o token do número de teste (o token nunca vai ao banco)
 *   META_REVIEW_TEST_RECIPIENT_DIGITS opcional: celular (só dígitos, com DDI) cadastrado como destinatário de teste
 *                                     na Meta. Cria só o contato e uma conversa VAZIA na loja demo (nenhuma mensagem
 *                                     fabricada), para o vídeo A responder pelo HUB dentro da janela de 24 h aberta
 *                                     por uma mensagem real do celular. Exige o número de teste mapeado.
 *
 * Travas (falha fechada):
 *   - o database precisa conter "demo" ou "review" no nome e NÃO pode conter "prod";
 *   - o nome confirmado precisa ser igual a current_database();
 *   - o banco não pode ter nenhuma loja fora do prefixo `meta-review-` (impede rodar num banco comercial);
 *   - nenhuma senha/token é impresso; o relatório só traz ids, contagens e flags.
 */
import { randomBytes } from "node:crypto"
import { execFileSync } from "node:child_process"
import { writeFileSync, existsSync } from "node:fs"
import { dirname, resolve, relative, isAbsolute } from "node:path"
import bcrypt from "bcryptjs"
import { PrismaClient, Prisma } from "../../generated/prisma"

export const DEMO_STORE_ID = "meta-review-demo-loja"
export const DEMO_PREFIX = "meta-review-"
export const DEMO_MODULES = ["home", "service", "catalog", "stock", "reports", "whatsapp", "finance"] as const
const REVIEWER_ROLE = "GERENTE" as const

export function nomeDeBancoPermitido(nome: string): boolean {
  const n = nome.toLowerCase()
  return /(demo|review)/.test(n) && !n.includes("prod")
}

export function caminhoForaDoRepo(arquivo: string, raizRepo: string): boolean {
  const rel = relative(resolve(raizRepo), resolve(arquivo))
  return rel.startsWith("..") || isAbsolute(rel)
}

/** Recusa controlada: vira código de saída 2 em main(), sem process.exit no meio de uma transação. */
export class Recusa extends Error {}

function falhar(msg: string): never {
  throw new Recusa(msg)
}

/** Raiz real do repositório (não depende do diretório de onde o script foi chamado). */
function raizDoRepositorio(): string {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim()
}

async function conferirBanco(db: PrismaClient, confirmado: string) {
  const [{ banco }] = await db.$queryRaw<Array<{ banco: string }>>`select current_database() as banco`
  if (!nomeDeBancoPermitido(banco)) falhar(`database "${banco}" não é de demonstração (precisa conter demo/review e não conter prod)`)
  if (banco !== confirmado) falhar(`META_REVIEW_DEMO_CONFIRM_DB="${confirmado}" difere de current_database()="${banco}"`)
  const alheias = await db.store.count({ where: { NOT: { id: { startsWith: DEMO_PREFIX } } } })
  if (alheias > 0) falhar(`o banco tem ${alheias} loja(s) fora do prefixo ${DEMO_PREFIX}: não é um banco exclusivo da demo`)
  return banco
}

const CLIENTES = [
  ["Ana Exemplo Demonstração", "+55 11 90000-0101"],
  ["Bruno Fictício Teste", "+55 11 90000-0102"],
  ["Carla Sintética", "+55 11 90000-0103"],
  ["Diego Amostra", "+55 11 90000-0104"],
] as const

const PRODUTOS = [
  ["DEMO-PEL-01", "Película de vidro (demonstração)", 8, 29.9, 9.5],
  ["DEMO-CAP-01", "Capa protetora (demonstração)", 12, 49.9, 18],
  ["DEMO-CAR-01", "Carregador USB-C 20W (demonstração)", 6, 89.9, 41],
  ["DEMO-BAT-01", "Bateria de reposição (demonstração)", 4, 159.9, 70],
] as const

async function provisionar(db: PrismaClient, raizRepo: string) {
  const email = (process.env.META_REVIEW_REVIEWER_EMAIL ?? "").trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) falhar("META_REVIEW_REVIEWER_EMAIL ausente ou inválido")

  const existente = await db.adminUser.findUnique({ where: { email }, select: { id: true, accessScope: true, lojaId: true } })
  if (existente && (existente.accessScope !== "STORE" || existente.lojaId !== DEMO_STORE_ID)) {
    falhar("já existe usuário com esse e-mail fora do escopo da demo; não altero")
  }
  const trocarSenha = !existente || process.env.META_REVIEW_ROTATE_PASSWORD === "1"

  let senha = process.env.META_REVIEW_REVIEWER_PASSWORD ?? ""
  let senhaGerada = false
  if (!senha && trocarSenha) {
    const out = process.env.META_REVIEW_CREDENTIALS_OUT ?? ""
    if (!out) falhar("sem META_REVIEW_REVIEWER_PASSWORD é obrigatório META_REVIEW_CREDENTIALS_OUT (fora do repositório)")
    if (!caminhoForaDoRepo(out, raizRepo)) falhar("META_REVIEW_CREDENTIALS_OUT precisa ficar FORA do repositório")
    if (existsSync(out)) falhar("META_REVIEW_CREDENTIALS_OUT já existe; não sobrescrevo credenciais")
    senha = randomBytes(18).toString("base64url")
    senhaGerada = true
  }
  if (trocarSenha && senha.length < 16) falhar("a senha do revisor precisa ter pelo menos 16 caracteres")
  if (senhaGerada && !existsSync(dirname(resolve(process.env.META_REVIEW_CREDENTIALS_OUT!)))) {
    falhar("a pasta de META_REVIEW_CREDENTIALS_OUT não existe; crie-a antes (a senha só é gravada lá)")
  }

  // Verificações puras do número de teste ANTES de qualquer escrita.
  const phoneNumberId = (process.env.META_REVIEW_TEST_PHONE_NUMBER_ID ?? "").trim()
  const tokenEnvKey = (process.env.META_REVIEW_TEST_TOKEN_ENV_KEY ?? "").trim()
  if (phoneNumberId) {
    if (!/^\d{5,32}$/.test(phoneNumberId)) falhar("META_REVIEW_TEST_PHONE_NUMBER_ID precisa ser o id numérico do número de teste")
    if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(tokenEnvKey)) falhar("META_REVIEW_TEST_TOKEN_ENV_KEY precisa ser o NOME de uma variável (o token nunca vai ao banco)")
    if (tokenEnvKey === "WHATSAPP_ACCESS_TOKEN") falhar("o número de teste não pode reutilizar o token padrão do número comercial")
    const outro = await db.whatsAppPhoneNumber.findUnique({ where: { phoneNumberId }, select: { storeId: true } })
    if (outro && outro.storeId !== DEMO_STORE_ID) falhar("phone_number_id já mapeado para outra loja")
  }
  const destinatario = (process.env.META_REVIEW_TEST_RECIPIENT_DIGITS ?? "").trim()
  if (destinatario) {
    if (!/^\d{10,15}$/.test(destinatario)) falhar("META_REVIEW_TEST_RECIPIENT_DIGITS precisa ter só dígitos com DDI (10 a 15)")
    if (!phoneNumberId) falhar("META_REVIEW_TEST_RECIPIENT_DIGITS exige META_REVIEW_TEST_PHONE_NUMBER_ID (número de teste)")
  }
  const hash = trocarSenha ? await bcrypt.hash(senha, 12) : undefined

  const moduleAccess = { version: 1, modules: [...DEMO_MODULES] }
  await db.$transaction(async (tx) => {
    await tx.store.upsert({
      where: { id: DEMO_STORE_ID },
      update: { moduleAccess },
      create: {
        id: DEMO_STORE_ID, name: "Aurora Assistência Técnica (Demonstração)", profile: "ASSISTENCIA", moduleAccess,
        settings: { create: { printerConfig: { pdvMainLayout: "classic", capabilities: { version: 1, business: { primaryBranch: "assistencia" } } } } },
      },
    })
    const comum = { role: REVIEWER_ROLE, accessScope: "STORE", lojaId: DEMO_STORE_ID, active: true, mustChangePassword: false } as const
    const user = existente
      ? await tx.adminUser.update({ where: { id: existente.id }, data: { ...comum, ...(hash ? { password: hash } : {}) }, select: { id: true } })
      : await tx.adminUser.create({ data: { ...comum, email, name: "Meta App Reviewer (demo)", password: hash! }, select: { id: true } })
    await tx.adminUserStore.createMany({ data: [{ adminUserId: user.id, storeId: DEMO_STORE_ID }], skipDuplicates: true })
    // O revisor nunca fica ligado a outra loja.
    await tx.adminUserStore.deleteMany({ where: { adminUserId: user.id, NOT: { storeId: DEMO_STORE_ID } } })

    await tx.cliente.createMany({
      data: CLIENTES.map(([name, phone], i) => ({ id: `${DEMO_PREFIX}cli-${i + 1}`, storeId: DEMO_STORE_ID, name, phone, city: "São Paulo (fictício)" })),
      skipDuplicates: true,
    })
    await tx.produto.createMany({
      data: PRODUTOS.map(([sku, name, stock, price, custo]) => ({
        id: `${DEMO_PREFIX}prd-${sku}`, storeId: DEMO_STORE_ID, sku, name, stock, price, precoCusto: custo, category: "Acessórios",
      })),
      skipDuplicates: true,
    })
    await tx.ordemServico.createMany({
      data: [
        ["OS-DEMO-0001", 1, "Smartphone de demonstração A", "Tela trincada", 350],
        ["OS-DEMO-0002", 2, "Smartphone de demonstração B", "Não carrega", 180],
        ["OS-DEMO-0003", 3, "Tablet de demonstração", "Bateria viciada", 260],
      ].map(([numero, c, equipamento, defeito, valor]) => ({
        id: `${DEMO_PREFIX}os-${numero}`, storeId: DEMO_STORE_ID, numero: String(numero), clienteId: `${DEMO_PREFIX}cli-${c}`,
        equipamento: String(equipamento), defeito: String(defeito), valorBase: Number(valor), valorTotal: Number(valor),
        payload: { demo: true },
      })),
      skipDuplicates: true,
    })

    await tx.financeiroPerfil.createMany({ data: [{ tipo: "EMPRESA", storeId: DEMO_STORE_ID }], skipDuplicates: true })
    const perfil = await tx.financeiroPerfil.findUniqueOrThrow({ where: { storeId: DEMO_STORE_ID }, select: { id: true } })
    await tx.perfilMembro.createMany({ data: [{ perfilId: perfil.id, storeId: DEMO_STORE_ID, adminUserId: user.id }], skipDuplicates: true })
    await tx.carteiraFinanceira.createMany({
      data: [{
        id: `${DEMO_PREFIX}cart-caixa`, storeId: DEMO_STORE_ID, perfilId: perfil.id, nome: "Caixa (demonstração)", tipo: "caixa",
        saldoInicial: 1500, saldoAtual: 1500, saldoInicialCentavos: new Prisma.Decimal(150000), saldoAtualCentavos: new Prisma.Decimal(150000),
        precisaoStatus: "CENTAVOS",
      }],
      skipDuplicates: true,
    })
    const hoje = new Date()
    const dia = (d: number) => new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() + d))
    const iso = (d: Date) => d.toISOString().slice(0, 10)
    await tx.contaPagarTitulo.createMany({
      data: [["aluguel", "Aluguel da loja (fictício)", 1200, 5], ["fornecedor", "Fornecedor de peças (fictício)", 640.5, 12]].map(([k, descricao, valor, d]) => ({
        id: `${DEMO_PREFIX}pagar-${k}`, storeId: DEMO_STORE_ID, perfilId: perfil.id, descricao: String(descricao), valor: Number(valor),
        valorCentavos: new Prisma.Decimal(Math.round(Number(valor) * 100)), precisaoStatus: "CENTAVOS",
        vencimento: iso(dia(Number(d))), vencimentoEm: dia(Number(d)), status: "pendente", localKey: `meta-review-demo:pagar:${k}`,
      })),
      skipDuplicates: true,
    })
    await tx.contaReceberTitulo.createMany({
      data: [["os1", "OS-DEMO-0001", "Ana Exemplo Demonstração", 350, 3], ["os2", "OS-DEMO-0002", "Bruno Fictício Teste", 180, 7]].map(([k, descricao, cliente, valor, d]) => ({
        id: `${DEMO_PREFIX}receber-${k}`, storeId: DEMO_STORE_ID, perfilId: perfil.id, descricao: String(descricao), cliente: String(cliente),
        valor: Number(valor), valorCentavos: new Prisma.Decimal(Math.round(Number(valor) * 100)), precisaoStatus: "CENTAVOS",
        vencimento: iso(dia(Number(d))), vencimentoEm: dia(Number(d)), status: "pendente", localKey: `meta-review-demo:receber:${k}`,
      })),
      skipDuplicates: true,
    })

    if (phoneNumberId) {
      await tx.whatsAppPhoneNumber.upsert({
        where: { phoneNumberId },
        update: { storeId: DEMO_STORE_ID, wabaId: (process.env.META_REVIEW_TEST_WABA_ID ?? "").trim(), tokenEnvKey, active: true },
        create: { phoneNumberId, storeId: DEMO_STORE_ID, wabaId: (process.env.META_REVIEW_TEST_WABA_ID ?? "").trim(), tokenEnvKey, displayPhone: "Número de teste Meta" },
      })
    }

    if (destinatario) {
      const contato = await tx.whatsAppContact.upsert({
        where: { whatsapp_contact_store_phone: { storeId: DEMO_STORE_ID, phoneDigits: destinatario } },
        create: { storeId: DEMO_STORE_ID, phoneDigits: destinatario, waExternalId: destinatario, displayName: "Destinatário de teste (demonstração)" },
        update: {},
      })
      const existente = await tx.whatsAppConversation.findFirst({ where: { storeId: DEMO_STORE_ID, contactId: contato.id }, select: { id: true } })
      if (!existente) await tx.whatsAppConversation.create({ data: { storeId: DEMO_STORE_ID, contactId: contato.id } })
    }
  }, { timeout: 30_000, maxWait: 10_000 })

  if (senhaGerada) {
    writeFileSync(process.env.META_REVIEW_CREDENTIALS_OUT!, `META_REVIEW_REVIEWER_EMAIL=${email}\nMETA_REVIEW_REVIEWER_PASSWORD=${senha}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" })
  }
  return { senhaGerada, senhaTrocada: trocarSenha }
}

export type RelatorioIsolamento = {
  banco: string; lojas: number; lojaDemo: boolean; modulos: string[]; revisores: number
  revisorEscopoLoja: boolean; revisorSemPlataforma: boolean; revisorLojas: string[]; revisorPapel: string
  clientes: number; produtos: number; ordens: number; titulosPagar: number; titulosReceber: number
  numerosWhatsApp: number; revisorAtivo: boolean; tokenComercialEmUso: boolean; ok: boolean
}

export async function verificar(db: PrismaClient, banco: string): Promise<RelatorioIsolamento> {
  const store = await db.store.findUnique({ where: { id: DEMO_STORE_ID }, select: { moduleAccess: true } })
  const revisores = await db.adminUser.findMany({ where: { lojaId: DEMO_STORE_ID }, select: { role: true, accessScope: true, active: true, adminUserStores: { select: { storeId: true } } } })
  const todosUsuarios = await db.adminUser.count()
  const r = revisores[0]
  const modulos = ((store?.moduleAccess as { modules?: string[] } | null)?.modules ?? []).slice().sort()
  const rel: RelatorioIsolamento = {
    banco,
    lojas: await db.store.count(),
    lojaDemo: Boolean(store),
    modulos,
    revisores: revisores.length,
    revisorEscopoLoja: r?.accessScope === "STORE",
    revisorSemPlataforma: r ? r.accessScope === "STORE" && !["SUPER_ADMIN", "ADMIN"].includes(String(r.role)) : false,
    revisorLojas: r?.adminUserStores.map((s) => s.storeId) ?? [],
    revisorPapel: String(r?.role ?? ""),
    clientes: await db.cliente.count({ where: { storeId: DEMO_STORE_ID } }),
    produtos: await db.produto.count({ where: { storeId: DEMO_STORE_ID } }),
    ordens: await db.ordemServico.count({ where: { storeId: DEMO_STORE_ID } }),
    titulosPagar: await db.contaPagarTitulo.count({ where: { storeId: DEMO_STORE_ID } }),
    titulosReceber: await db.contaReceberTitulo.count({ where: { storeId: DEMO_STORE_ID } }),
    numerosWhatsApp: await db.whatsAppPhoneNumber.count({ where: { storeId: DEMO_STORE_ID } }),
    revisorAtivo: r?.active === true,
    tokenComercialEmUso: (await db.whatsAppPhoneNumber.count({ where: { tokenEnvKey: "WHATSAPP_ACCESS_TOKEN" } })) > 0,
    ok: false,
  }
  rel.ok = rel.lojaDemo && rel.lojas === 1 && rel.revisores === 1 && todosUsuarios === 1 && rel.revisorEscopoLoja && rel.revisorSemPlataforma &&
    rel.revisorLojas.length === 1 && rel.revisorLojas[0] === DEMO_STORE_ID &&
    rel.revisorAtivo && !rel.tokenComercialEmUso &&
    // Módulos exatamente iguais aos da demo (lista fechada, não lista de bloqueio).
    modulos.join(",") === [...DEMO_MODULES].sort().join(",")
  return rel
}

async function main() {
  const url = process.env.META_REVIEW_DEMO_DATABASE_URL ?? ""
  const confirmado = (process.env.META_REVIEW_DEMO_CONFIRM_DB ?? "").trim()
  if (!url) falhar("META_REVIEW_DEMO_DATABASE_URL ausente (não há fallback para DATABASE_URL)")
  if (!confirmado) falhar("META_REVIEW_DEMO_CONFIRM_DB ausente")
  const db = new PrismaClient({ datasourceUrl: url, log: [] })
  try {
    const banco = await conferirBanco(db, confirmado)
    const soVerificar = process.argv.includes("--verify")
    const prov = soVerificar ? null : await provisionar(db, raizDoRepositorio())
    const rel = await verificar(db, banco)
    console.log(JSON.stringify({ modo: soVerificar ? "verify" : "provision", ...(prov ?? {}), ...rel }))
    if (!rel.ok) process.exitCode = 3
  } finally {
    await db.$disconnect()
  }
}

if (process.argv[1] && /provision-demo-tenant\.(ts|js|mjs)$/.test(process.argv[1])) {
  main().catch((e) => {
    if (e instanceof Recusa) {
      console.error(`META_REVIEW_DEMO_RECUSADO: ${e.message}`)
      process.exit(2)
    }
    // Mensagem genérica: erros do Prisma podem conter a URL ou valores de linha.
    console.error("META_REVIEW_DEMO_ERRO:", e instanceof Error ? e.name + ": " + e.message.split("\n").slice(-1)[0].slice(0, 200) : "falha")
    process.exit(1)
  })
}

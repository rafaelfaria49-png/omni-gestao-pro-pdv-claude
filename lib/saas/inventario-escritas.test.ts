import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
// Gerador em JS puro (também roda como CLI: `node scripts/saas/inventario-escritas.mjs`).
import { gerarInventario } from "../../scripts/saas/inventario-escritas.mjs"
import { CLASSES_ESCRITA } from "@/lib/saas/enforcement"
import { classeDaRequisicao, INVENTARIO_ESCRITAS, lerEntrada } from "@/lib/saas/inventario-escritas"
import { PLANO_VENDAS_E_ESTOQUE } from "@/lib/saas/planos"

/**
 * GUARDA DO INVENTÁRIO DE ESCRITAS — OMNI-SAAS-002 (R-P0-01).
 * Falha quando uma rota/Server Action que grava não está classificada, quando a classificação não
 * corresponde ao código (gate ausente, classe divergente, checagem transacional ausente) ou quando
 * "fora do plano" aponta para módulo que o plano concede.
 */

const RAIZ = path.resolve(__dirname, "../..")
type Entrada = { tipo: "rota" | "acao"; chave: string; arquivo: string; escrita: boolean }
const inventario = gerarInventario(RAIZ) as Entrada[]
const escritas = inventario.filter((e) => e.escrita)
const ler = (arquivo: string) => readFileSync(path.join(RAIZ, arquivo), "utf8").replace(/\r\n/g, "\n")

const APLICACOES = /^(requireModuleApi|requireModuleAction|livre|sem_loja|gate:[a-z-]+|fora_do_plano:[A-Za-z]+)$/

/** Onde fica a checagem transacional quando ela não está no próprio arquivo da rota. */
const ESCRITOR_TX: Record<string, string[]> = {
  "app/api/ops/venda-persist/route.ts POST": ["lib/ops-upsert-venda.ts"],
  "app/api/ops/venda-persist/v2/route.ts POST": ["lib/ops-upsert-venda.ts", "lib/vendas/sale-writer-v2.ts"],
  "app/api/ops/trocas/route.ts POST": ["lib/pdv/trocas/troca-service.ts"],
  "app/api/platform/provision/route.ts POST": ["lib/saas/provisionamento-comercial.ts"],
  "app/api/platform/saas/clientes/route.ts POST": ["lib/saas/provisionamento-comercial.ts"],
  "app/api/saas/cadastro/verificar/route.ts POST": ["lib/saas/cadastro/provisionar.ts"],
}

/** Gates de domínio: o arquivo da entrada (ou o do gate) aplica o modo comercial. */
const GATES: Record<string, { arquivos: string[]; padrao: RegExp }> = {
  "gate:pessoas": { arquivos: ["lib/pessoas/scope.ts"], padrao: /exigirEntitlementLojas\(/ },
  "gate:identificacao": { arquivos: ["lib/identificacao/access.server.ts"], padrao: /requireModuleAction\(sid, "catalog", classe\)/ },
  "gate:vestuario": { arquivos: ["app/actions/vestuario-catalogo.ts"], padrao: /requireModuleAction\(sid, "catalog", classe\)/ },
  "gate:cadastros-import": { arquivos: ["app/clientes-import-actions.ts"], padrao: /exigirEntitlementLojas\(/ },
  // #473: resolveDocumentosApi chama o gate central (que lê a classe deste manifesto pela URL).
  "gate:vendas-documentos": { arquivos: ["lib/vendas-documentos/api-gate.ts"], padrao: /requireModuleApi\(req, "pdv"\)/ },
}

/**
 * `fora_do_plano:<módulo>` só significa algo se o arquivo passar por um gate que CONFERE módulo (ou
 * allowlist própria): o callback `jwt` recorta os módulos das lojas comerciais ao plano, e é este
 * gate que transforma o recorte em recusa. Gates indiretos aceitos (a definição de cada um é
 * conferida no teste) — qualquer outro caminho reprova.
 */
const GATES_MODULO: { chamada: RegExp; definicao: { arquivo: string; padrao: RegExp } }[] = [
  { chamada: /\brequireModuleApi\(|\brequireModuleAction\(/, definicao: { arquivo: "lib/auth/module-access.ts", padrao: /export async function requireModuleApi/ } },
  { chamada: /\bresolveAparelhoApi\(/, definicao: { arquivo: "lib/aparelhos/api-gate.ts", padrao: /requireModuleApi\(req, mode === "hub" \? "deviceCatalog" : "pdv"\)[\s\S]*hasModule\(session, "deviceCatalog", storeId\)/ } },
  { chamada: /\brequireCatalogoLojaWrite\(/, definicao: { arquivo: "lib/catalogo-aparelhos/loja-catalogo-api.ts", padrao: /requireModuleApi\(req, "deviceCatalog"\)/ } },
  { chamada: /\bresolveComercialApi\(|\bresolveComercialOSApi\(/, definicao: { arquivo: "lib/comercial/api-gate.ts", padrao: /requireModuleApi\(req, "service"\)/ } },
  { chamada: /from "@\/lib\/operacoes-v3\/guard-os-comercial"/, definicao: { arquivo: "lib/operacoes-v3/guard-os-comercial.ts", padrao: /modulosDoPlano\(e\.planoId, \["service"\]\)/ } },
  // Gestor Money: allowlist de lojas por ambiente (loja comercial nova nunca está nela).
  { chamada: /\brequireGestorMoneyApiContext\(/, definicao: { arquivo: "lib/gestor-money/server/auth-boundary.ts", padrao: /gestorMoneyAtivoParaLoja\(parsed\.data\.storeId\)/ } },
]

/**
 * O arquivo passa por gate de módulo, ou a função DELEGA a uma action irmã (`./x-actions`) cujo
 * arquivo passa (ex.: `acoes-resultado-actions` envolve as actions de OS para devolver resultado).
 */
function passaPorGateDeModulo(arquivo: string, funcao?: string, visitados = new Set<string>()): boolean {
  if (visitados.has(arquivo)) return false
  visitados.add(arquivo)
  const fonte = ler(arquivo)
  if (GATES_MODULO.some((g) => g.chamada.test(fonte))) return true
  if (!funcao) return false
  const corpo = corpoDaFuncao(fonte, funcao)
  for (const m of fonte.matchAll(/import\s*\{([^}]*)\}\s*from\s*"\.\/([\w-]+)"/g)) {
    const nomes = m[1].split(",").map((n) => n.replace(/^\s*type\s+/, "").trim().split(/\s+as\s+/).pop()!.trim()).filter(Boolean)
    const irmao = path.join(path.dirname(arquivo), m[2] + ".ts").replace(/\\/g, "/")
    if (nomes.some((n) => new RegExp(`\\b${n}\\(`).test(corpo)) && passaPorGateDeModulo(irmao, undefined, visitados)) return true
  }
  return false
}

/** Corpo aproximado de uma função exportada (até o próximo `export`). */
function corpoDaFuncao(fonte: string, nome: string): string {
  const i = fonte.search(new RegExp(`export\\s+(async\\s+function|const)\\s+${nome}\\b`))
  if (i < 0) return ""
  const resto = fonte.slice(i + 10)
  const j = resto.search(/\nexport\s/)
  return fonte.slice(i, j < 0 ? undefined : i + 10 + j)
}

describe("inventário de escritas × código (SAAS-002)", () => {
  it("o gerador encontra o universo esperado (sanidade: não pode encolher sem querer)", () => {
    expect(inventario.filter((e) => e.tipo === "rota").length).toBeGreaterThan(450)
    expect(inventario.filter((e) => e.tipo === "acao").length).toBeGreaterThan(240)
    expect(escritas.length).toBeGreaterThan(540)
  })

  it("toda entrada de escrita está classificada — e nada classificado deixou de existir", () => {
    const noCodigo = new Set(escritas.map((e) => e.chave))
    const semClasse = [...noCodigo].filter((k) => !(k in INVENTARIO_ESCRITAS))
    const obsoletas = Object.keys(INVENTARIO_ESCRITAS).filter((k) => !noCodigo.has(k))
    expect(semClasse, "rota/ação que grava sem linha em lib/saas/inventario-escritas.ts").toEqual([])
    expect(obsoletas, "linha do inventário sem entrada correspondente no código").toEqual([])
  })

  it("cada linha tem classe e aplicação válidas", () => {
    const invalidas = Object.entries(INVENTARIO_ESCRITAS).filter(([, v]) => {
      const e = lerEntrada(v)
      return !(CLASSES_ESCRITA as readonly string[]).includes(e.classe) || !APLICACOES.test(e.aplicacao)
    })
    expect(invalidas).toEqual([])
  })

  it("`fora_do_plano:<módulo>` nunca aponta para módulo concedido pelo plano", () => {
    const plano = new Set<string>(PLANO_VENDAS_E_ESTOQUE.modulos)
    const erradas = Object.entries(INVENTARIO_ESCRITAS).filter(([, v]) => {
      const a = lerEntrada(v).aplicacao
      return a.startsWith("fora_do_plano:") && plano.has(a.slice("fora_do_plano:".length))
    })
    expect(erradas).toEqual([])
  })

  it("`fora_do_plano`: toda entrada passa por um gate que confere módulo/allowlist (esconder o menu não basta)", () => {
    for (const g of GATES_MODULO) expect(g.definicao.padrao.test(ler(g.definicao.arquivo)), g.definicao.arquivo).toBe(true)
    const semGate = inventario
      .filter((e) => lerEntrada(INVENTARIO_ESCRITAS[e.chave] ?? "").aplicacao.startsWith("fora_do_plano:"))
      .filter((e) => !passaPorGateDeModulo(e.arquivo, e.chave.split("#")[1]))
      .map((e) => e.chave)
    expect(semGate).toEqual([])
  })

  it("`requireModuleApi`: a rota chama o gate central (direto ou por gate de domínio que o chama)", () => {
    const faltando = escritas
      .filter((e) => e.tipo === "rota" && lerEntrada(INVENTARIO_ESCRITAS[e.chave] ?? "").aplicacao === "requireModuleApi")
      .filter((e) => !/requireModuleApi\(/.test(corpoDaFuncao(ler(e.arquivo), e.chave.split(" ")[1]) || ler(e.arquivo)))
      .map((e) => e.chave)
    expect(faltando).toEqual([])
  })

  it("`plataforma | requireModuleApi`: o gate é o da plataforma", () => {
    const erradas = inventario
      .filter((e) => e.tipo === "rota")
      .filter((e) => { const v = lerEntrada(INVENTARIO_ESCRITAS[e.chave] ?? ""); return v.classe === "plataforma" && v.aplicacao === "requireModuleApi" })
      .filter((e) => !/requireModuleApi\(\s*\w+\s*,\s*"platform"/.test(ler(e.arquivo)))
      .map((e) => e.chave)
    expect(erradas).toEqual([])
  })

  it("`leitura` não grava: corpo da action/método sem create/update/upsert/delete/\$executeRaw", () => {
    // Limite conhecido: escrita INDIRETA (via service) não é detectada aqui — por isso a classe também
    // é conferida contra o `requireModuleAction`/gate e a revisão humana do manifesto.
    const ESCRITA = /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw|INSERT\s+INTO|UPDATE\s+"|DELETE\s+FROM/i
    // Exceções JUSTIFICADAS (sem dado de cliente, idempotentes) — acrescentar aqui exige revisão.
    const GRAVA_NA_LEITURA = new Set([
      "app/actions/terminais.ts#listTerminais", // semeia os terminais padrão da loja (createMany skipDuplicates) na 1ª leitura
    ])
    const gravam = inventario
      .filter((e) => lerEntrada(INVENTARIO_ESCRITAS[e.chave] ?? "").classe === "leitura" && !GRAVA_NA_LEITURA.has(e.chave))
      .filter((e) => {
        const corpo = corpoDaFuncao(ler(e.arquivo), e.tipo === "acao" ? e.chave.split("#")[1] : e.chave.split(" ")[1])
        return !corpo || ESCRITA.test(corpo) // corpo não localizado também reprova (nada passa calado)
      })
      .map((e) => e.chave)
    expect(gravam).toEqual([])
  })

  it("`requireModuleAction`: a Server Action passa a MESMA classe do inventário", () => {
    const divergentes: string[] = []
    for (const e of escritas.filter((x) => x.tipo === "acao")) {
      const v = lerEntrada(INVENTARIO_ESCRITAS[e.chave] ?? "")
      if (v.aplicacao !== "requireModuleAction") continue
      const corpo = corpoDaFuncao(ler(e.arquivo), e.chave.split("#")[1])
      const classes = [...corpo.matchAll(/requireModuleAction\(\s*[^,()]+,\s*"[A-Za-z]+",\s*"([a-z_]+)"\s*\)/g)].map((m) => m[1])
      if (!classes.length || classes.some((c) => c !== v.classe)) divergentes.push(`${e.chave} → ${classes.join(",") || "sem gate"} ≠ ${v.classe}`)
    }
    expect(divergentes).toEqual([])
  })

  it("gates de domínio aplicam o modo comercial", () => {
    const usados = new Set(Object.values(INVENTARIO_ESCRITAS).map((v) => lerEntrada(v).aplicacao).filter((a) => a.startsWith("gate:")))
    const semRegra = [...usados].filter((g) => !GATES[g])
    expect(semRegra).toEqual([])
    for (const [g, regra] of Object.entries(GATES)) {
      expect(regra.arquivos.some((a) => regra.padrao.test(ler(a))), g).toBe(true)
    }
  })

  it("`+tx:<contexto>`: a checagem existe DENTRO do escritor transacional", () => {
    const faltando: string[] = []
    for (const [chave, valor] of Object.entries(INVENTARIO_ESCRITAS)) {
      const { tx } = lerEntrada(valor)
      if (!tx) continue
      const arquivo = chave.split(/[ #]/)[0]
      const fontes = [arquivo, ...(ESCRITOR_TX[chave] ?? [])].map(ler).join("\n")
      const padrao = tx === "vagas" ? /assertVagaUsuario\(/ : new RegExp(`assertEscritaPermitida\\([\\s\\S]{0,200}tipo: "${tx}"`)
      if (!padrao.test(fontes)) faltando.push(`${chave} (${tx})`)
    }
    expect(faltando).toEqual([])
  })

  it("venda, caixa, recebimento, troca e devolução são classificados para decisão na transação", () => {
    for (const k of [
      "app/api/ops/venda-persist/route.ts POST",
      "app/api/ops/venda-persist/v2/route.ts POST",
      "app/api/ops/caixa/operacao/route.ts POST",
      "app/api/ops/caixa/abrir/route.ts POST",
      "app/api/pdv/receber-conta/route.ts POST",
      "app/api/pdv/receber-conta-lote/route.ts POST",
      "app/api/ops/trocas/route.ts POST",
      "app/api/ops/devolucao/route.ts POST",
    ]) {
      const e = lerEntrada(INVENTARIO_ESCRITAS[k])
      expect(e.classe, k).toBe("operacao_caixa")
      expect(e.tx, k).toBe(k.includes("/caixa/abrir/") ? "abrir_caixa" : "movimento_caixa")
    }
  })
})

describe("classe por URL e método (gate central)", () => {
  it("rota estática, dinâmica, consulta via POST e escrita não inventariada", () => {
    expect(classeDaRequisicao("/api/ops/caixa/abrir", "POST")).toBe("operacao_caixa")
    expect(classeDaRequisicao("/api/ops/caixa/fechar", "POST")).toBe("regularizacao")
    expect(classeDaRequisicao("/api/clientes/search", "POST")).toBe("leitura")
    expect(classeDaRequisicao("/api/produtos/prod_123", "PATCH")).toBe("escrita_operacional")
    expect(classeDaRequisicao("/api/produtos/bulk-check-dependencies", "POST")).toBe("leitura")
    expect(classeDaRequisicao("/api/vendas/v_1/cancelar", "POST")).toBe("regularizacao")
    expect(classeDaRequisicao("/api/rota-nova-sem-inventario", "POST")).toBe("escrita_operacional")
    expect(classeDaRequisicao("/api/rota-nova-sem-inventario", "GET")).toBe("leitura")
    expect(classeDaRequisicao("/api/ops/venda-persist/v2/", "POST")).toBe("operacao_caixa")
  })
})

describe("escritores de usuário só nos caminhos que conferem vaga", () => {
  it("`adminUser.create` / vínculo novo só nos arquivos conhecidos (scripts de E2E fora)", () => {
    const conhecidos = new Set([
      "app/api/admin/users/route.ts",
      "app/api/admin/users/[id]/route.ts",
      "lib/auth/provision-core.ts",
    ])
    const achados = new Set<string>()
    const { execSync } = require("node:child_process") as typeof import("node:child_process")
    const saida = execSync('git grep -l -E "adminUser\\.create\\(|adminUserStore\\.create(Many)?\\(|adminUserStores: \\{ create" -- app lib', { cwd: RAIZ, encoding: "utf8" })
    for (const l of saida.split("\n").map((s) => s.trim()).filter(Boolean)) if (!/\.test\.tsx?$/.test(l)) achados.add(l)
    expect([...achados].filter((a) => !conhecidos.has(a))).toEqual([])
    // O núcleo compartilhado só é chamado por caminhos que conferem vaga ou criam loja legada.
    expect(ler("lib/saas/cadastro/provisionar.ts")).toMatch(/assertVagaUsuario\(/)
    expect(ler("lib/saas/provisionamento-comercial.ts")).toMatch(/assertVagaUsuario\(/)
  })
})

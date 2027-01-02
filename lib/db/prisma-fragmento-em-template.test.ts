/**
 * Guarda: nenhum `$queryRaw`/`$executeRaw` em template recebe um fragmento `Prisma.join/sql/raw/empty`.
 *
 * No servidor próprio o `proxy.ts` e as rotas rodam no MESMO processo, e o client global nasce da
 * cópia do Prisma empacotada com o proxy. Ela não reconhece o fragmento criado pela cópia da rota e
 * o envia como parâmetro jsonb (`operator does not exist: text = jsonb`): foi o que derrubou o
 * recebimento em lote do F9 e o cancelamento de venda a prazo. Testes sem bundler não pegam isso.
 * Lista de valores: `= ANY(${ids}::text[])`.
 */
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const RAIZ = path.join(__dirname, "..", "..")
const PASTAS = ["app", "lib", "workers"]
/** Só o worker G006 executa (processo próprio, sem `proxy.ts`): há uma cópia única do Prisma. */
const SO_NO_WORKER = new Set(["lib/gestor-money-assistente/whatsapp/persistencia.ts"])
const FRAGMENTO = /\bPrisma\s*\.\s*(join|sql|raw|empty)\b/

function fontes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const alvo = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === "node_modules" ? [] : fontes(alvo)
    return /\.tsx?$/.test(e.name) && !/\.(test|spec|pg)\.tsx?$/.test(e.name) ? [alvo] : []
  })
}

/** Linhas dos templates `$queryRaw`/`$executeRaw` que interpolam um fragmento (direto ou por variável). */
function violacoes(texto: string, nome = "fonte.ts"): number[] {
  const ast = ts.createSourceFile(nome, texto, ts.ScriptTarget.Latest, true)
  const fragmentos = new Set<string>()
  const linhas: number[] = []
  const coletar = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && FRAGMENTO.test(n.initializer.getText(ast))
      && !/\$(queryRaw|executeRaw)/.test(n.initializer.getText(ast))) fragmentos.add(n.name.text)
    ts.forEachChild(n, coletar)
  }
  const visitar = (n: ts.Node) => {
    if (ts.isTaggedTemplateExpression(n) && /\$(queryRaw|executeRaw)$/.test(n.tag.getText(ast)) && ts.isTemplateExpression(n.template)) {
      for (const { expression } of n.template.templateSpans) {
        if (FRAGMENTO.test(expression.getText(ast)) || (ts.isIdentifier(expression) && fragmentos.has(expression.text))) {
          linhas.push(ast.getLineAndCharacterOfPosition(n.getStart(ast)).line + 1)
          break
        }
      }
    }
    ts.forEachChild(n, visitar)
  }
  coletar(ast)
  visitar(ast)
  return linhas
}

describe("fragmento Prisma dentro de $queryRaw em template", () => {
  it("a guarda reconhece o padrão que quebrou o F9 e aceita ANY(array)", () => {
    expect(violacoes("tx.$queryRaw<X[]>`SELECT 1 WHERE id IN (${Prisma.join(ids)})`")).toEqual([1])
    expect(violacoes("const w = Prisma.sql`a = 1`\ndb.$executeRaw`DELETE FROM t WHERE ${w}`")).toEqual([2])
    expect(violacoes("tx.$queryRaw`SELECT 1 WHERE id = ANY(${ids}::text[])`")).toEqual([])
    expect(violacoes("tx.$queryRaw(Prisma.sql`SELECT 1 WHERE ${Prisma.sql`x = 1`}`)")).toEqual([])
  })

  it("nenhuma consulta do servidor usa o padrão", () => {
    const achados = PASTAS.flatMap((pasta) => fontes(path.join(RAIZ, pasta))).flatMap((arquivo) => {
      const texto = readFileSync(arquivo, "utf8")
      if (!FRAGMENTO.test(texto) || !/\$(queryRaw|executeRaw)/.test(texto)) return []
      const rel = path.relative(RAIZ, arquivo).replaceAll(path.sep, "/")
      return SO_NO_WORKER.has(rel) ? [] : violacoes(texto, arquivo).map((linha) => `${rel}:${linha}`)
    })
    expect(achados).toEqual([])
  }, 30_000)
})

/**
 * GM-CONEXOES-ANDROID-001 — harness de homologação do app Android contra as rotas REAIS + PG descartável.
 * Só roda com GM_ANDROID_E2E=1 e GESTOR_MONEY_REAL_PG_URL local; nunca toca produção.
 *
 * Sobe http://0.0.0.0:55580 com:
 *   /api/gestor-money/dispositivo/*  → handlers reais (o emulador chega por http://10.0.2.2:55580)
 *   /__ctl/codigo   → gera código de pareamento para o usuário sintético (rota web real)
 *   /__ctl/estado   → central + capturas pendentes (rotas web reais)
 *   /__ctl/revogar  → revoga todos os aparelhos ativos do usuário (rota web real)
 *   /__ctl/fim      → encerra o harness
 * Uso: GM_ANDROID_E2E=1 GESTOR_MONEY_REAL_PG_URL=… npx vitest run test/gestor-money/android-e2e.harness.test.ts
 */
import { createServer } from "node:http"
import { randomUUID } from "node:crypto"
import type { Session } from "next-auth"
import { NextRequest } from "next/server"
import { describe, expect, it, vi } from "vitest"
import { modulosSinteticos } from "@/test/gastos/sessao-modulos"
import { localFixtureDatasource } from "@/lib/db/datasource-policy.mjs"

const session = vi.hoisted(() => ({ current: null as Session | null }))
const dbUrl = vi.hoisted(() => process.env.GESTOR_MONEY_REAL_PG_URL?.trim())
const ligado = process.env.GM_ANDROID_E2E === "1" && !!dbUrl

vi.mock("@/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/prisma", async () => {
  if (!dbUrl) return { prisma: null, prismaEnsureConnected: async () => {} }
  const { PrismaClient } = await import("@/generated/prisma")
  const client = new PrismaClient({ datasources: { db: { url: dbUrl } }, log: [] })
  return { prisma: client, prismaEnsureConnected: () => client.$connect() }
})

import { prisma } from "@/lib/prisma"
import { declararDonoPessoalRls } from "@/lib/gastos/rls-contexto"
import { GET as conexoesGET } from "@/app/api/gestor-money/conexoes/route"
import { POST as pareamentoPOST } from "@/app/api/gestor-money/conexoes/pareamento/route"
import { DELETE as dispositivoDELETE } from "@/app/api/gestor-money/conexoes/dispositivos/[dispositivoId]/route"
import { GET as capturasGET } from "@/app/api/gestor-money/conexoes/capturas/route"
import { POST as parearPOST } from "@/app/api/gestor-money/dispositivo/parear/route"
import { GET as sessaoGET, DELETE as sessaoDELETE } from "@/app/api/gestor-money/dispositivo/sessao/route"
import { PUT as permissoesPUT } from "@/app/api/gestor-money/dispositivo/permissoes/route"
import { POST as capturasPOST } from "@/app/api/gestor-money/dispositivo/capturas/route"

describe.skipIf(!ligado)("harness Android (manual)", () => {
  it("atende o emulador até /__ctl/fim", { timeout: 60 * 60_000 }, async () => {
    localFixtureDatasource(dbUrl!)
    vi.stubEnv("GESTOR_MONEY_ENABLED", "true")
    vi.stubEnv("GESTOR_MONEY_DISPOSITIVOS", "ligado")
    const user = `gm-android-e2e-${randomUUID().slice(0, 8)}`
    await prisma.adminUser.create({ data: { id: user, email: `${user}@example.invalid`, password: "sintetico", role: "ADMIN" } })
    await prisma.$transaction(async (tx) => {
      await declararDonoPessoalRls(tx, user)
      await tx.financeiroPerfil.create({ data: { tipo: "PESSOAL", ownerAdminUserId: user } })
    })
    session.current = {
      expires: "2099-01-01T00:00:00.000Z",
      user: { id: user, role: "ADMIN", name: "Usuário sintético", lojaId: "loja-x", allowedStoreIds: ["loja-x"],
        storeAccess: "restricted", storeModules: modulosSinteticos(["loja-x"]) },
    } as Session

    const rotas: Record<string, Partial<Record<string, (r: NextRequest) => Promise<Response>>>> = {
      "/api/gestor-money/dispositivo/parear": { POST: parearPOST },
      "/api/gestor-money/dispositivo/sessao": { GET: sessaoGET, DELETE: sessaoDELETE },
      "/api/gestor-money/dispositivo/permissoes": { PUT: permissoesPUT },
      "/api/gestor-money/dispositivo/capturas": { POST: capturasPOST },
    }
    const log: string[] = []
    let fim: () => void = () => {}
    const terminou = new Promise<void>((r) => { fim = r })

    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://10.0.2.2:55580")
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const body = chunks.length ? Buffer.concat(chunks).toString() : undefined
      let out: Response
      try {
        if (url.pathname === "/__ctl/codigo") out = await pareamentoPOST()
        else if (url.pathname === "/__ctl/estado") {
          const [c, p] = await Promise.all([conexoesGET(), capturasGET(new NextRequest("http://x/api?estado=PENDENTE"))])
          out = Response.json({ conexoes: await c.json(), capturas: await p.json(), log })
        } else if (url.pathname === "/__ctl/revogar") {
          const ativos = await prisma.gmDispositivo.findMany({ where: { adminUserId: user, estado: "ATIVO" }, select: { id: true } })
          for (const a of ativos) {
            await dispositivoDELETE(new NextRequest(`http://x/${a.id}`, { method: "DELETE" }), { params: Promise.resolve({ dispositivoId: a.id }) })
          }
          out = Response.json({ revogados: ativos.length })
        } else if (url.pathname === "/__ctl/fim") {
          out = Response.json({ ok: true })
          fim()
        } else {
          const h = rotas[url.pathname]?.[req.method ?? "GET"]
          if (!h) out = new Response("not found", { status: 404 })
          else {
            const headers = new Headers()
            for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v)
            out = await h(new NextRequest(url, { method: req.method, headers, body }))
            log.push(`${new Date().toISOString()} ${req.method} ${url.pathname} → ${out.status}${body && url.pathname.endsWith("capturas") ? " " + body : ""}`)
          }
        }
      } catch (e) {
        out = new Response(String(e), { status: 500 })
      }
      res.writeHead(out.status, Object.fromEntries(out.headers.entries()))
      res.end(Buffer.from(await out.arrayBuffer()))
    })
    await new Promise<void>((r) => server.listen(55580, "0.0.0.0", r))
    console.log("HARNESS_PRONTO http://0.0.0.0:55580 usuario=" + user)
    await terminou
    server.close()
    vi.unstubAllEnvs()
    expect(true).toBe(true)
  })
})

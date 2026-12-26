import { prisma } from "@/lib/prisma"
import { jsonOk, loyaltyErrorResponse, requireLoyaltyApi } from "@/lib/loyalty/server/api-auth"
import { getProgram } from "@/lib/loyalty/server/program"

export async function GET(req: Request) {
  const guard = await requireLoyaltyApi(req, { mode: "read", check: (p) => p.viewHub || p.useAtCounter })
  if (!guard.ok) return guard.response
  try {
    const url = new URL(req.url)
    const q = url.searchParams.get("q")?.trim() || ""
    const program = await getProgram(prisma, guard.ctx.storeId)
    const enrolledIds = program
      ? (
          await prisma.loyaltyMember.findMany({
            where: { storeId: guard.ctx.storeId, programId: program.id },
            select: { clienteId: true },
          })
        ).map((m) => m.clienteId)
      : []

    const clients = await prisma.cliente.findMany({
      where: {
        storeId: guard.ctx.storeId,
        ...(enrolledIds.length > 0 ? { id: { notIn: enrolledIds } } : {}),
        ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }] } : {}),
      },
      select: { id: true, name: true, phone: true },
      orderBy: { name: "asc" },
      take: 30,
    })

    return jsonOk({
      regulamentoVersion: program?.regulamentoVersion ?? "v1",
      clients: clients.map((c) => ({
        clienteId: c.id,
        name: c.name,
        phoneMasked: c.phone ? `••••-${c.phone.replace(/\D/g, "").slice(-4)}` : null,
      })),
    })
  } catch (err) {
    return loyaltyErrorResponse(err)
  }
}

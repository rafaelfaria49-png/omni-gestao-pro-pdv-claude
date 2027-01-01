/** Roda uma vez quando o servidor sobe, antes do primeiro pedido. Nunca impede o servidor de subir. */
export async function register() {
  // O Next troca NEXT_RUNTIME na compilação: escrito assim, o Prisma não entra no pacote do edge.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NEXT_PHASE === "phase-production-build" || process.env.GESTOR_MONEY_ENABLED !== "true") return
    try {
      const [{ prisma }, { manterLojasLiberadas }] = await Promise.all([import("@/lib/prisma"), import("@/lib/gestor-money/liberacao/lojas")])
      await Promise.race([manterLojasLiberadas(prisma), new Promise(pronto => setTimeout(pronto, 5_000))])
    } catch {
      console.warn("[gestor-money] lista de lojas liberadas indisponível ao iniciar; valem só as do servidor.")
    }
  }
}

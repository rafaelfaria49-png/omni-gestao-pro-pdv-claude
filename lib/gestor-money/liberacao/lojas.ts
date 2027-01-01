import type { PrismaClient } from "@/generated/prisma"
import { gestorMoneyAtivo, registrarLojasLiberadas } from "@/lib/gastos/ativacao"

/** De quanto em quanto tempo cada processo confere a lista; quem salva na tela da plataforma vale na hora. */
const INTERVALO_MS = 30_000
type Db = Pick<PrismaClient, "gmLiberacao">

/** Lê do banco as lojas liberadas pela plataforma. Falhou: fica a última lista conhecida (nenhuma, ao iniciar). */
export async function carregarLojasLiberadas(db: Db): Promise<boolean> {
  try {
    const lojas = await db.gmLiberacao.findMany({ where: { ativo: true }, select: { storeId: true } })
    registrarLojasLiberadas(lojas.map(l => l.storeId))
    return true
  } catch {
    return false
  }
}

/** Primeira leitura antes de atender e releitura periódica. Devolve como parar. */
export async function manterLojasLiberadas(db: Db, intervaloMs = INTERVALO_MS): Promise<() => void> {
  if (!gestorMoneyAtivo()) return () => undefined
  await carregarLojasLiberadas(db)
  let lendo = false
  const relogio = setInterval(() => {
    if (lendo) return
    lendo = true
    void carregarLojasLiberadas(db).finally(() => { lendo = false })
  }, intervaloMs)
  relogio.unref?.()
  return () => clearInterval(relogio)
}

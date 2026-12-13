import "server-only"

import { PrismaClient } from "@/generated/prisma"
import { exigirPapelSql } from "@/lib/gastos/channels"
import { canalGestaoLigado } from "./webhook"

let ingress: PrismaClient | null = null

export function clienteIngressGestorMoney() {
  const url = process.env.GESTOR_MONEY_INGRESS_DATABASE_URL?.trim()
  if (!url || !canalGestaoLigado(process.env)) return null
  ingress ??= new PrismaClient({ datasources: { db: { url } }, log: [] })
  return ingress
}

export async function lerCanalGestaoRegistrado() {
  const db = clienteIngressGestorMoney()
  if (!db) return null
  await exigirPapelSql(db, "omni_gastos_ingress")
  return db.whatsAppCanal.findFirst({
    where: { papel: "GESTAO", storeId: null },
    select: { ativo: true, versao: true },
    orderBy: [{ ativo: "desc" }, { createdAt: "desc" }],
  })
}

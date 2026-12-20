/** Só pelo preparador que já provou banco vazio + descartável, ANTES da migration P03. */
import { localFixtureDatasource } from "../../lib/db/datasource-policy.mjs"

/**
 * O banco aqui está no schema HISTÓRICO (pré-P03), mas o Prisma Client gerado é o da branch.
 * Os delegates (`store.create` etc.) projetam/RETURNING colunas de migrations posteriores
 * (ex.: `stores.organizationId`, SAAS-001A) e quebram com P2022. Por isso o legado sintético é
 * gravado em SQL parametrizado, citando só colunas que existem no schema histórico — os dados
 * são exatamente os mesmos de antes.
 */
export async function seedP03LegacyFixture(PrismaClient, url) {
  const db = new PrismaClient({ datasourceUrl: localFixtureDatasource(url) })
  const produtos = [
    { id: "p03-hist-a", name: "Legado A", sku: "HIST-COLLISION", barcode: null, stock: 7, price: 29.9, metadata: { codigosAlias: [" hist-alias ", "\talias-v ", 17, null], atributos: { cor: "Azul" } } },
    { id: "p03-hist-b", name: "Legado B", sku: null, barcode: "HIST-COLLISION", stock: 3, price: 19.9, metadata: { codigosAlias: ["hist-alias"] } },
  ]
  try {
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO "stores" ("id", "name", "cnpj", "phone", "updatedAt")
        VALUES ('p03-history', 'Histórico sintético pré-P03', '00.000.000/0000-00', '0', now())`
      for (const p of produtos) {
        await tx.$executeRaw`INSERT INTO "estoque_produtos" ("id", "storeId", "name", "sku", "barcode", "stock", "price", "metadata", "updatedAt")
          VALUES (${p.id}, 'p03-history', ${p.name}, ${p.sku}, ${p.barcode}, ${p.stock}, ${p.price}, ${JSON.stringify(p.metadata)}::jsonb, now())`
      }
    })
    console.log("P03_LEGACY_FIXTURE_BEFORE_MIGRATION_OK (somente dados sintéticos)")
  } finally { await db.$disconnect() }
}

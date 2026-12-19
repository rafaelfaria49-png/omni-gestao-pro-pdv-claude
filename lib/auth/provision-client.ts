import "server-only"
import bcrypt from "bcryptjs"
import { z } from "zod"
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { BASIC_MODULE_ACCESS, MODULES } from "./access-policy"
import { generateTemporaryPassword } from "./password-policy"
import { RAMOS_PROVISIONAMENTO, criarLojaEAdministrador } from "./provision-core"

export const provisionClientSchema = z.object({
  storeName: z.string().trim().min(1).max(200), name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(254),
  branch: z.enum(RAMOS_PROVISIONAMENTO),
  modules: z.array(z.enum(MODULES)).default(BASIC_MODULE_ACCESS.modules),
}).strict()

type Provisionado = { store: { id: string; name: string }; user: { id: string; email: string } }

/**
 * `aoCriar` (opcional) roda DENTRO da transação, depois de criar loja e usuário: se lançar,
 * nada é gravado. Sem ele, o comportamento é o de sempre.
 */
export async function provisionClient(
  input: z.infer<typeof provisionClientSchema>,
  opts?: { aoCriar?: (tx: Prisma.TransactionClient, criado: Provisionado) => Promise<void> },
) {
  const temporaryPassword = generateTemporaryPassword()
  const hash = await bcrypt.hash(temporaryPassword, 12)
  const result = await prisma.$transaction(async (tx) => {
    // Núcleo compartilhado com o self-service (SAAS-001B); aqui com senha temporária e troca obrigatória.
    const { store, user } = await criarLojaEAdministrador(tx, {
      storeName: input.storeName, name: input.name, email: input.email, branch: input.branch,
      modules: input.modules, passwordHash: hash, mustChangePassword: true,
    })
    await opts?.aoCriar?.(tx, { store, user })
    return { store, user }
  })
  return { ...result, temporaryPassword }
}
